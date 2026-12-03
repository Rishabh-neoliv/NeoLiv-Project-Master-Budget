// Checks that the app's API routes refuse people who may not act (security review, 2026-12-01: "never trust the
// frontend", IDOR). check-access.mjs covers the database rules; this one sends real requests to the running app as
// signed-in people and checks each is refused AND that nothing changed.
//   npm run dev   (in another terminal), then:
//   node --env-file=.env.local scripts/check-api-access.mjs [http://localhost:3000]
// Creates throwaway accounts (Rishabh's address with a +tag, random password; no email is sent) and two throwaway
// projects, and deletes them all again. Refused attempts that the app records (team and role changes) stay in the
// read-only role activity log, as they should.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const pw = randomBytes(18).toString("base64url") + "Aa1";
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let failed = 0, total = 0;
const check = (label, ok, extra = "") => { total++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !extra ? "" : `  (${extra})`}`); if (!ok) failed++; };

// a signed-in person's cookies, made the way the app's own sign-in makes them
const cookieFor = async (email) => {
  const jar = new Map();
  const c = createServerClient(url, pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)) } });
  const { error } = await c.auth.signInWithPassword({ email, password: pw });
  if (error) throw new Error(`${email}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
};
const call = async (cookie, method, path, body) => {
  const res = await fetch(base + path, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, text: await res.text() };
};
const refused = (r) => r.status >= 400 && r.status < 500;

const stamp = Date.now().toString(36);
const made = [], projects = [];
const person = async (tag, flags = {}) => {
  const email = `rishabh.soni.ext+api-${tag}-${stamp}@neoliv.in`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: `API check ${tag}` } });
  if (error) throw error;
  made.push(data.user.id);
  if (Object.keys(flags).length) await admin.from("profiles").update(flags).eq("id", data.user.id);
  return { id: data.user.id, email };
};
const project = async (kind, region, team) => {
  const { data: tpl } = await admin.from("templates").select("stamp").eq("is_current", true).single();
  const { data: p, error } = await admin.from("projects").insert({ name: `API check ${kind} ${region} ${stamp}`, region, template: tpl.stamp, kind }).select("id").single();
  if (error) throw error;
  projects.push(p.id);
  // every row names its access: rows with different fields would send an empty access for the others
  const { error: tErr } = await admin.from("project_members").insert(team.map((t) => ({ project_id: p.id, access: "edit", ...t })));
  if (tErr) throw new Error("setting up the test team: " + tErr.message);
  return p.id;
};
// what a refused request must not have changed
const state = async (pid, who) => {
  const [{ data: p }, { data: team }, { data: prof }, { count: users }] = await Promise.all([
    admin.from("projects").select("status, inputs, rates, updated_at, kind").eq("id", pid).maybeSingle(),
    admin.from("project_members").select("user_id, dept, access").eq("project_id", pid).order("user_id"),
    admin.from("profiles").select("is_admin, is_subadmin, is_master, regions, name").eq("id", who).single(),
    admin.from("profiles").select("id", { count: "exact", head: true }),
  ]);
  return JSON.stringify({ p, team, prof, users });
};

try {
  const lead = await person("baseline"), member = await person("member"), viewer = await person("viewer"), outsider = await person("outsider");
  const sub = await person("subadmin", { is_subadmin: true, regions: ["NCR"] });
  // master templates (migration 0009): a plain admin and a master admin
  const boss = await person("admin", { is_admin: true }), master = await person("master", { is_admin: true, is_master: true });
  const { data: tplRow } = await admin.from("templates").select("stamp").eq("is_current", true).single();
  const tplPath = `/api/admin/templates/${encodeURIComponent(tplRow.stamp)}`;
  const P = await project("test", "NCR", [{ user_id: lead.id, dept: "BD" }, { user_id: member.id, dept: "Design" }, { user_id: viewer.id, dept: "Operations", access: "view" }]);
  const M = await project("live", "MMR", [{ user_id: lead.id, dept: "BD" }]);
  const [cMember, cViewer, cOut, cSub, cBoss, cMaster] = await Promise.all([member, viewer, outsider, sub, boss, master].map((u) => cookieFor(u.email)));

  // the sign-in really works: the team member can read what an outsider can't
  const own = await call(cMember, "GET", `/api/projects/${P}/draft/excel`);
  check("a team member can download their project's draft (sign-in works)", own.status === 200, `status ${own.status}: ${own.text.slice(0, 160)}`);

  const tries = [
    ["signed out: save a draft", null, "PUT", `/api/projects/${P}/draft`, { inputs: { C8: 1 } }, P, outsider.id],
    ["outsider: save the draft", cOut, "PUT", `/api/projects/${P}/draft`, { inputs: { C8: 1 } }, P, outsider.id],
    ["outsider: submit the draft", cOut, "PUT", `/api/projects/${P}/draft`, { inputs: {}, submit: true }, P, outsider.id],
    ["outsider: take a workflow step", cOut, "POST", `/api/projects/${P}/action`, { key: "design_start" }, P, outsider.id],
    ["outsider: change project rates", cOut, "PUT", `/api/projects/${P}/rates`, { rates: { "Roadworks!F10": 1 } }, P, outsider.id],
    ["outsider: add themselves to the team", cOut, "PUT", `/api/projects/${P}/team`, { team: [{ user_id: lead.id, dept: "BD" }, { user_id: outsider.id, dept: "BD", access: "manage" }] }, P, outsider.id],
    ["outsider: start a file upload", cOut, "POST", `/api/projects/${P}/files`, { action: "start", name: "x.pdf", size: 10, type: "application/pdf" }, P, outsider.id],
    ["outsider: download the draft", cOut, "GET", `/api/projects/${P}/draft/excel`, null, P, outsider.id],
    ["outsider: delete the project", cOut, "DELETE", `/api/admin/projects/${P}`, null, P, outsider.id],
    ["view-only member: save the draft", cViewer, "PUT", `/api/projects/${P}/draft`, { inputs: { C8: 1 } }, P, viewer.id],
    ["view-only member: change rates", cViewer, "PUT", `/api/projects/${P}/rates`, { rates: { "Roadworks!F10": 1 } }, P, viewer.id],
    ["view-only member: change the team", cViewer, "PUT", `/api/projects/${P}/team`, { team: [{ user_id: lead.id, dept: "BD" }, { user_id: viewer.id, dept: "Operations", access: "manage" }] }, P, viewer.id],
    ["edit member (not Base Line): change the team", cMember, "PUT", `/api/projects/${P}/team`, { team: [{ user_id: lead.id, dept: "BD" }, { user_id: member.id, dept: "Design", access: "manage" }] }, P, member.id],
    ["sub-admin NCR: save a draft on an MMR project", cSub, "PUT", `/api/projects/${M}/draft`, { inputs: { C8: 1 } }, M, sub.id],
    ["sub-admin NCR: change an MMR project's team", cSub, "PUT", `/api/projects/${M}/team`, { team: [{ user_id: sub.id, dept: "BD" }] }, M, sub.id],
    ["member: create a project", cOut, "POST", `/api/projects`, { name: `API check sneaky ${stamp}`, region: "NCR", kind: "live", team: [{ user_id: outsider.id, dept: "BD" }] }, P, outsider.id],
    ["member: invite someone", cOut, "POST", `/api/admin/users`, { name: "API check invite", email: `rishabh.soni.ext+api-invite-${stamp}@neoliv.in`, sendEmail: false }, P, outsider.id],
    ["member: edit another member", cOut, "PATCH", `/api/admin/users`, { id: member.id, name: "Changed by outsider" }, P, member.id],
    ["member: make themselves admin", cOut, "POST", `/api/admin/users/${outsider.id}`, { action: "set_role", role: "admin" }, P, outsider.id],
    ["member: remove another member", cOut, "POST", `/api/admin/users/${member.id}`, { action: "remove" }, P, member.id],
    ["member: give themselves project access", cOut, "PUT", `/api/admin/users/${outsider.id}/projects`, { assignments: [{ projectId: P, dept: "BD", access: "manage" }] }, P, outsider.id],
    ["sub-admin: make themselves admin", cSub, "POST", `/api/admin/users/${sub.id}`, { action: "set_role", role: "admin" }, P, sub.id],
    ["sub-admin: give themselves another region", cSub, "POST", `/api/admin/users/${sub.id}`, { action: "set_region", region: "MMR" }, P, sub.id],
    ["member: upload a master template", cOut, "POST", `/api/admin/templates`, { action: "start", name: "x.xlsx", size: 10 }, P, outsider.id],
    ["admin (not master): download a master template", cBoss, "GET", tplPath, null, P, boss.id],
    ["admin (not master): upload a master template", cBoss, "POST", `/api/admin/templates`, { action: "start", name: "x.xlsx", size: 10 }, P, boss.id],
    ["admin (not master): unlock the master templates", cBoss, "POST", `/api/admin/templates/unlock`, { password: pw }, P, boss.id],
    ["admin (not master): make themselves master admin", cBoss, "POST", `/api/admin/users/${boss.id}`, { action: "set_role", role: "master", password: pw }, P, boss.id],
    ["admin (not master): change a master admin's role", cBoss, "POST", `/api/admin/users/${master.id}`, { action: "set_role", role: "member", password: pw }, P, master.id],
    ["admin (not master): stop a master admin being admin", cBoss, "POST", `/api/admin/users/${master.id}`, { action: "remove_admin" }, P, master.id],
    ["master admin, not unlocked: download a master template", cMaster, "GET", tplPath, null, P, master.id],
    ["master admin: unlock with a wrong password", cMaster, "POST", `/api/admin/templates/unlock`, { password: "wrong-" + pw }, P, master.id],
    ["master admin: make an admin master admin with a wrong password", cMaster, "POST", `/api/admin/users/${boss.id}`, { action: "set_role", role: "master", password: "wrong-" + pw }, P, boss.id],
  ];
  for (const [label, cookie, method, path, body, pid, who] of tries) {
    const before = await state(pid, who);
    const r = await call(cookie, method, path, body);
    const after = await state(pid, who);
    check(`${label}: refused, nothing changed`, refused(r) && before === after, `status ${r.status}${before === after ? "" : ", DATA CHANGED"}`);
  }

  // a master admin who isn't unlocked gets "locked" (423), and with the right password the template downloads
  const lockedTpl = await call(cMaster, "GET", tplPath);
  check("master admin, not unlocked: the template answer is 'locked' (423)", lockedTpl.status === 423, `status ${lockedTpl.status}`);
  const un = await fetch(base + "/api/admin/templates/unlock", { method: "POST", headers: { cookie: cMaster, "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
  const unlockCookie = (un.headers.get("set-cookie") ?? "").match(/nl_master_unlock=[^;]+/)?.[0];
  check("master admin: unlocks with their own password", un.status === 200 && !!unlockCookie, `status ${un.status}`);
  const got = await fetch(base + tplPath, { headers: { cookie: `${cMaster}; ${unlockCookie}` } });
  check("master admin, unlocked: the template downloads", got.status === 200, `status ${got.status}`);
  const stolen = await call(`${cBoss}; ${unlockCookie}`, "GET", tplPath);
  check("another admin can't use the master admin's unlock", refused(stolen), `status ${stolen.status}`);

  // admin pages: a member is sent away and gets none of the members' details
  const page = await call(cOut, "GET", "/admin/members");
  check("member: Administration → Team members shows no member details", !page.text.includes(member.email) && !page.text.includes(lead.email), `status ${page.status}`);
  const left = (await admin.from("projects").select("id").ilike("name", `API check sneaky ${stamp}`)).data ?? [];
  check("no project was created by a member", left.length === 0);
  const invited = (await admin.from("profiles").select("id").ilike("email", `rishabh.soni.ext+api-invite-${stamp}@neoliv.in`)).data ?? [];
  check("no account was invited by a member", invited.length === 0);
} catch (e) {
  failed++;
  console.error("FAIL", e instanceof Error ? e.message : e);
} finally {
  const sneaky = (await admin.from("projects").select("id").ilike("name", `API check%${stamp}`)).data ?? [];
  for (const p of new Set([...projects, ...sneaky.map((x) => x.id)])) {
    await admin.from("activity").delete().eq("project_id", p);
    await admin.from("project_members").delete().eq("project_id", p);
    await admin.from("projects").delete().eq("id", p);
  }
  const extra = (await admin.from("profiles").select("id").ilike("email", `rishabh.soni.ext+api-%-${stamp}@neoliv.in`)).data ?? [];
  for (const id of new Set([...made, ...extra.map((x) => x.id)])) await admin.auth.admin.deleteUser(id);
  console.log(failed ? `${failed} of ${total} API access checks FAILED` : `all ${total} API access checks passed`);
  process.exit(failed ? 1 : 0);
}
