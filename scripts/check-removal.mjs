// Checks removing a member and "Ask an admin for access" (migration 0011; user, 2026-12-04) against the running app:
//   removing someone ends their open session at once (pages send them to sign-in, API calls are refused), their
//   password sign-in is refused as a removed account, restoring lets them back in; access requests are NeoLiv-only,
//   one per email, shown to staff, closed by approve (only once they can sign in) or decline.
//   npm run dev   (in another terminal), then:
//   node --env-file=.env.local scripts/check-removal.mjs [http://localhost:3000]
// Throwaway accounts on Rishabh's address with a +tag and random passwords; no email is sent. Everything it makes is
// deleted again (its role activity lines stay: that log is read-only).
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const pw = randomBytes(18).toString("base64url") + "Aa1";
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let failed = 0, total = 0;
const check = (label, ok, extra = "") => { total++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !extra ? "" : `  (${extra})`}`); if (!ok) failed++; };

const signIn = async (email) => {
  const jar = new Map();
  const c = createServerClient(url, pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)) } });
  const { error } = await c.auth.signInWithPassword({ email, password: pw });
  return { error, cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; ") };
};
const call = async (cookie, method, path, body, headers = {}) => {
  const res = await fetch(base + path, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, location: res.headers.get("location") ?? "", text: await res.text() };
};

const stamp = Date.now().toString(36);
const made = [], emails = [];
const person = async (tag, flags = {}) => {
  const email = `rishabh.soni.ext+rm-${tag}-${stamp}@neoliv.in`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: `Removal check ${tag}` } });
  if (error) throw error;
  made.push(data.user.id); emails.push(email);
  if (Object.keys(flags).length) await admin.from("profiles").update(flags).eq("id", data.user.id);
  return { id: data.user.id, email };
};

try {
  const { error: colErr } = await admin.from("profiles").select("removed_at").limit(1);
  if (colErr) throw new Error("migration 0011 isn't run yet (profiles.removed_at is missing)");

  const boss = await person("admin", { is_admin: true });
  const m = await person("member");
  const bossC = (await signIn(boss.email)).cookie;
  const s1 = await signIn(m.email);
  check("member signs in", !s1.error, s1.error?.message);
  const mC = s1.cookie;
  check("member opens My overview", (await call(mC, "GET", "/overview")).status === 200);

  const rm = await call(bossC, "POST", `/api/admin/users/${m.id}`, { action: "remove" });
  check("admin removes the member", rm.status === 200, rm.text.slice(0, 120));
  const { data: prof } = await admin.from("profiles").select("removed_at").eq("id", m.id).single();
  check("removed_at is set", !!prof?.removed_at);

  const page = await call(mC, "GET", "/overview");
  check("their open session: a page sends them to sign-in", page.status >= 300 && page.status < 400 && page.location.includes("/login?error=removed"), `${page.status} ${page.location}`);
  const rsc = await call(mC, "GET", "/projects", undefined, { RSC: "1" });
  check("a live refresh (RSC request) is sent to sign-in too", rsc.status >= 300 && rsc.status < 400 && rsc.location.includes("/login"), `${rsc.status} ${rsc.location}`);
  const api = await call(mC, "GET", "/api/notifications");
  check("their API calls are refused (401)", api.status === 401, `${api.status}`);
  const apiW = await call(mC, "PATCH", "/api/profile", { name: "Should not save" });
  check("a write is refused too", apiW.status === 401, `${apiW.status}`);
  const s2 = await signIn(m.email);
  check("password sign-in is refused as removed (user_banned)", s2.error?.code === "user_banned" || /banned/i.test(s2.error?.message ?? ""), s2.error?.message ?? "signed in!");

  // access requests
  const bad = await call(null, "POST", "/api/access-requests", { name: "Outsider", email: `someone-${stamp}@example.com` });
  check("a non-NeoLiv email can't ask", bad.status === 400, `${bad.status}`);
  const ask = await call(null, "POST", "/api/access-requests", { name: "Removal check member", email: m.email, note: "please" });
  check("the removed member asks for access", ask.status === 200, ask.text.slice(0, 120));
  const again = await call(null, "POST", "/api/access-requests", { name: "Removal check member", email: m.email, note: "please, again" });
  const { data: open } = await admin.from("access_requests").select("id, note").ilike("email", m.email).eq("status", "open");
  check("asking again keeps one open request (note updated)", again.status === 200 && open?.length === 1 && open[0].note === "please, again", JSON.stringify(open));
  const panel = await call(bossC, "GET", "/admin/members");
  check("admin sees it on Members", panel.status === 200 && panel.text.includes(m.email) && panel.text.includes("Access requests"));
  const bell = JSON.parse((await call(bossC, "GET", "/api/notifications")).text);
  check("…and in the bell", (bell.items ?? []).some((n) => n.kind === "request" && n.text.includes("asks for access")));
  const member2 = await person("plain");
  const m2C = (await signIn(member2.email)).cookie;
  const nosy = await call(m2C, "POST", `/api/admin/access-requests/${open[0].id}`, { action: "approve" });
  check("an ordinary member can't answer requests", nosy.status === 403, `${nosy.status}`);
  const early = await call(bossC, "POST", `/api/admin/access-requests/${open[0].id}`, { action: "approve" });
  check("approve is refused while they're still removed", early.status === 400, `${early.status} ${early.text.slice(0, 80)}`);
  const back = await call(bossC, "POST", `/api/admin/users/${m.id}`, { action: "restore" });
  check("admin restores them", back.status === 200, back.text.slice(0, 120));
  const ok = await call(bossC, "POST", `/api/admin/access-requests/${open[0].id}`, { action: "approve" });
  check("…then approve closes the request", ok.status === 200, ok.text.slice(0, 120));
  const s3 = await signIn(m.email);
  check("they can sign in again", !s3.error, s3.error?.message);
  check("and open My overview", (await call(s3.cookie, "GET", "/overview")).status === 200);
  const twice = await call(bossC, "POST", `/api/admin/access-requests/${open[0].id}`, { action: "decline" });
  check("an answered request can't be answered again", twice.status === 404, `${twice.status}`);

  const newcomer = `rishabh.soni.ext+rm-new-${stamp}@neoliv.in`; emails.push(newcomer);
  await call(null, "POST", "/api/access-requests", { name: "New person", email: newcomer });
  const { data: nr } = await admin.from("access_requests").select("id").eq("email", newcomer).eq("status", "open").single();
  const noAcct = await call(bossC, "POST", `/api/admin/access-requests/${nr.id}`, { action: "approve" });
  check("approving someone with no account says to invite them first", noAcct.status === 400, `${noAcct.status}`);
  const dec = await call(bossC, "POST", `/api/admin/access-requests/${nr.id}`, { action: "decline" });
  const { data: decRow } = await admin.from("access_requests").select("status, decided_by").eq("id", nr.id).single();
  check("decline closes it", dec.status === 200 && decRow?.status === "declined" && decRow.decided_by === boss.id, JSON.stringify(decRow));

  // deleting permanently (admins only, removed people only, typed email)
  const gone = await person("delete");
  const sub = await person("sub", { is_subadmin: true, regions: ["NCR"] });
  const subC = (await signIn(sub.email)).cookie;
  const early2 = await call(bossC, "POST", `/api/admin/users/${gone.id}`, { action: "delete", confirm: gone.email });
  check("an active member can't be deleted (remove first)", early2.status === 400, `${early2.status}`);
  await call(bossC, "POST", `/api/admin/users/${gone.id}`, { action: "remove" });
  const bySub = await call(subC, "POST", `/api/admin/users/${gone.id}`, { action: "delete", confirm: gone.email });
  check("a regional admin can't delete", bySub.status === 403, `${bySub.status}`);
  const wrong = await call(bossC, "POST", `/api/admin/users/${gone.id}`, { action: "delete", confirm: "someone@neoliv.in" });
  check("a wrong confirmation email is refused", wrong.status === 400, `${wrong.status}`);
  const { data: before } = await admin.from("profiles").select("id").eq("id", gone.id).maybeSingle();
  check("…and nothing was deleted", !!before);
  const del = await call(bossC, "POST", `/api/admin/users/${gone.id}`, { action: "delete", confirm: gone.email.toUpperCase() });
  check("an admin deletes the removed member", del.status === 200, del.text.slice(0, 120));
  const { data: after } = await admin.from("profiles").select("id").eq("id", gone.id).maybeSingle();
  const { data: authAfter } = await admin.auth.admin.getUserById(gone.id);
  check("their profile and sign-in are gone", !after && !authAfter?.user);
  const { data: logRow } = await admin.from("audit_log").select("action, target_email").eq("target", gone.id).eq("action", "Member deleted permanently").eq("status", "success").maybeSingle();
  check("role activity records it, with their email", logRow?.target_email === gone.email, JSON.stringify(logRow));
} catch (e) {
  failed++; console.log("FAIL", e.message);
} finally {
  for (const e of emails) await admin.from("access_requests").delete().ilike("email", e);
  for (const id of made) await admin.auth.admin.deleteUser(id);
  console.log(`\n${total - failed} of ${total} checks passed${failed ? `, ${failed} FAILED` : ""}. Throwaway accounts and requests deleted.`);
  process.exit(failed ? 1 : 0);
}
