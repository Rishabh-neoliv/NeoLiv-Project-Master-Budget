// Checks "Move to Live / Demo projects" (user, 2026-12-04) against the running app: master admins only, with their
// password unless their Master templates unlock is open; both ways; who sees the project changes (a regional admin of
// its region sees it once Live); a line goes into the project's Activity.
//   npm run dev   (in another terminal), then:
//   node --env-file=.env.local scripts/check-move-kind.mjs [http://localhost:3000]
// Throwaway accounts (Rishabh's address with a +tag, random passwords) and a throwaway Demo project, all deleted again.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const pw = randomBytes(18).toString("base64url") + "Aa1";
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let failed = 0, total = 0;
const check = (label, ok, extra = "") => { total++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !extra ? "" : `  (${extra})`}`); if (!ok) failed++; };

const session = async (email) => {
  const jar = new Map();
  const c = createServerClient(url, pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)) } });
  const { error } = await c.auth.signInWithPassword({ email, password: pw });
  if (error) throw new Error(`${email}: ${error.message}`);
  return { cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; "), client: c };
};
const move = async (cookie, pid, body) => {
  const res = await fetch(`${base}/api/projects/${pid}/kind`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, text: await res.text(), setCookie: res.headers.get("set-cookie") ?? "" };
};

const stamp = Date.now().toString(36);
const made = [];
let pid = null;
const person = async (tag, flags = {}) => {
  const email = `rishabh.soni.ext+kind-${tag}-${stamp}@neoliv.in`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: `Kind check ${tag}` } });
  if (error) throw error;
  made.push(data.user.id);
  if (Object.keys(flags).length) await admin.from("profiles").update(flags).eq("id", data.user.id);
  return { id: data.user.id, email };
};

try {
  const master = await person("master", { is_admin: true, is_master: true });
  const plainAdmin = await person("admin", { is_admin: true });
  const regional = await person("regional", { is_subadmin: true, regions: ["NCR"] });
  const { data: tpl } = await admin.from("templates").select("stamp").eq("is_current", true).single();
  const { data: p, error } = await admin.from("projects").insert({ name: `Kind check ${stamp}`, region: "NCR", template: tpl.stamp, kind: "test" }).select("id").single();
  if (error) throw error;
  pid = p.id;

  const m = await session(master.email), a = await session(plainAdmin.email), r = await session(regional.email);
  const seen = async () => !!(await r.client.from("projects").select("id").eq("id", pid).maybeSingle()).data;
  check("before: the region's regional admin doesn't see the Demo project", !(await seen()));

  check("an admin who isn't master admin is refused", (await move(a.cookie, pid, { kind: "live" })).status === 403);
  check("a regional admin is refused", (await move(r.cookie, pid, { kind: "live" })).status === 403);
  check("a master admin without their password is asked for it (423)", (await move(m.cookie, pid, { kind: "live" })).status === 423);
  check("a wrong password is refused", (await move(m.cookie, pid, { kind: "live", password: "not-the-password" })).status === 400);
  const { data: still } = await admin.from("projects").select("kind").eq("id", pid).single();
  check("…and nothing changed", still.kind === "test");

  const ok = await move(m.cookie, pid, { kind: "live", password: pw });
  check("master admin with the password moves it to Live", ok.status === 200, ok.text.slice(0, 120));
  const { data: now } = await admin.from("projects").select("kind").eq("id", pid).single();
  check("it is Live now", now.kind === "live");
  check("the region's regional admin now sees it", await seen());
  const { data: line } = await admin.from("activity").select("action, dept, by").eq("project_id", pid).eq("details->>kind", "project_kind").order("at", { ascending: false }).limit(1).maybeSingle();
  check("Activity says who moved it", line?.action === "Moved from Demo projects to Live projects" && line.by === master.id, JSON.stringify(line));
  check("moving to the kind it already is, is refused", (await move(m.cookie, pid, { kind: "live", password: pw })).status === 400);

  // the unlock cookie from the first move: no password needed for 15 minutes
  const unlock = (ok.setCookie.match(/nl_master_unlock=[^;]+/) || [])[0];
  check("the move opened the 15-minute unlock", !!unlock);
  const back = await move(`${m.cookie}; ${unlock}`, pid, { kind: "test" });
  check("with the unlock open, it moves back to Demo without the password", back.status === 200, back.text.slice(0, 120));
  check("the regional admin no longer sees it", !(await seen()));
} catch (e) {
  failed++; console.log("FAIL", e.message);
} finally {
  if (pid) {
    await admin.from("activity").delete().eq("project_id", pid);
    await admin.from("project_members").delete().eq("project_id", pid);
    await admin.from("projects").delete().eq("id", pid);
  }
  for (const id of made) await admin.auth.admin.deleteUser(id);
  console.log(`\n${total - failed} of ${total} checks passed${failed ? `, ${failed} FAILED` : ""}. Throwaway accounts and project deleted.`);
  process.exit(failed ? 1 : 0);
}
