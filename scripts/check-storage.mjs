// Checks file storage end to end through the running app (lib/server/storage.ts, Azure move stage 1, 2026-12-01):
// project files (upload link, browser upload, download, delete, a fake file refused), a frozen R0 workbook (stored,
// downloads), master templates (locked until the master admin's password, download, a non-workbook upload refused),
// and deleting a Test project.
// Run it again on Azure move day against the new site.
//   npm run dev   (in another terminal), then:
//   node --env-file=.env.local scripts/check-storage.mjs [http://localhost:3000]
// Throwaway accounts (Rishabh's +tag address) and one throwaway Test project with dummy files only; all deleted
// afterwards. No email is sent while no email service is set in .env.local. Don't pipe it into head (cuts the clean-up).
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const pw = randomBytes(18).toString("base64url") + "Aa1";
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
let failed = 0, total = 0;
const check = (label, ok, extra = "") => { total++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !extra ? "" : `  (${extra})`}`); if (!ok) failed++; };
const cookieFor = async (email) => {
  const jar = new Map();
  const c = createServerClient(url, pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach(({ name, value }) => jar.set(name, value)) } });
  const { error } = await c.auth.signInWithPassword({ email, password: pw });
  if (error) throw error;
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
};
const api = async (cookie, method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null; try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* file */ }
  return { status: res.status, buf, json, headers: res.headers };
};
const inStore = async (store, path) => !(await admin.storage.from(store).download(path)).error;

const stamp = Date.now().toString(36), made = [];
let P = null;
try {
  const mk = async (tag, flags = {}) => {
    const email = `rishabh.soni.ext+store-${tag}-${stamp}@neoliv.in`;
    const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: `Storage check ${tag}` } });
    if (error) throw error; made.push(data.user.id);
    if (Object.keys(flags).length) await admin.from("profiles").update(flags).eq("id", data.user.id);
    return { id: data.user.id, email };
  };
  // master templates need a master admin (migration 0009) who unlocked them with their password
  const lead = await mk("baseline"), boss = await mk("admin", { is_admin: true, is_master: true });
  const { data: tpl } = await admin.from("templates").select("stamp").eq("is_current", true).single();
  const { data: p, error: pe } = await admin.from("projects").insert({ name: `Storage check ${stamp}`, region: "NCR", template: tpl.stamp, kind: "test" }).select("id").single();
  if (pe) throw pe; P = p.id;
  const { error: te } = await admin.from("project_members").insert({ project_id: P, user_id: lead.id, dept: "BD", access: "edit" });
  if (te) throw te;
  const cLead = await cookieFor(lead.email);
  let cBoss = await cookieFor(boss.email);

  // 1. a real (tiny) PDF: link, browser-style PUT, done, download, delete
  const pdf = new TextEncoder().encode("%PDF-1.4\n% storage check\n%%EOF\n");
  const link = (await api(cLead, "POST", `/api/projects/${P}/files`, { action: "start", name: "check.pdf", size: pdf.length, type: "application/pdf" })).json;
  check("Files: upload link handed out", !!link?.url && !!link?.headers, JSON.stringify(link));
  const put = await fetch(link.url, { method: "PUT", headers: link.headers, body: new Blob([pdf], { type: "application/pdf" }) });
  check("Files: browser upload to the link works", put.ok, `${put.status} ${await put.text().catch(() => "")}`);
  const done = await api(cLead, "POST", `/api/projects/${P}/files`, { action: "done", path: link.path, name: "check.pdf", size: pdf.length, type: "application/pdf" });
  check("Files: upload recorded", done.status === 200 && !!done.json?.file?.id, JSON.stringify(done.json));
  const fid = done.json?.file?.id;
  const dl = await api(cLead, "GET", `/api/projects/${P}/files/${fid}`);
  check("Files: download gives the same bytes, as a saved file", dl.status === 200 && dl.buf.length === pdf.length && dl.buf.every((b, i) => b === pdf[i]) && /attachment/.test(dl.headers.get("content-disposition") ?? ""), `status ${dl.status}, ${dl.buf.length} bytes`);
  const del = await api(cLead, "DELETE", `/api/projects/${P}/files/${fid}`);
  check("Files: delete removes it from storage", del.status === 200 && !(await inStore("files", link.path)), `status ${del.status}`);

  // 2. a fake PDF (web page inside): refused and removed from storage
  const fake = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  const l2 = (await api(cLead, "POST", `/api/projects/${P}/files`, { action: "start", name: "fake.pdf", size: fake.length, type: "application/pdf" })).json;
  await fetch(l2.url, { method: "PUT", headers: l2.headers, body: new Blob([fake]) });
  const d2 = await api(cLead, "POST", `/api/projects/${P}/files`, { action: "done", path: l2.path, name: "fake.pdf", size: fake.length, type: "application/pdf" });
  check("Files: a fake PDF is refused and removed from storage", d2.status === 400 && !(await inStore("files", l2.path)), `status ${d2.status} ${JSON.stringify(d2.json)}`);

  // 3. frozen revision: Base Line submits, R0 workbook is stored and downloads
  const sub = await api(cLead, "PUT", `/api/projects/${P}/draft`, { inputs: {}, submit: true });
  check("Revisions: Base Line submit freezes R0", sub.status === 200, `status ${sub.status} ${JSON.stringify(sub.json)}`);
  const v = (await admin.from("versions").select("xlsx_path").eq("project_id", P).eq("rev", 0).maybeSingle()).data;
  check("Revisions: R0 workbook stored", !!v?.xlsx_path && (await inStore("versions", v.xlsx_path)));
  const r0 = await api(cLead, "GET", `/api/projects/${P}/versions/0/download`);
  check("Revisions: R0 downloads as an .xlsx", r0.status === 200 && r0.buf[0] === 0x50 && r0.buf[1] === 0x4b, `status ${r0.status}`);

  // 4. templates: locked until the master admin enters their password; then the current template downloads and an
  //    upload of a non-workbook is refused and removed
  const locked = await api(cBoss, "GET", `/api/admin/templates/${encodeURIComponent(tpl.stamp)}`);
  check("Templates: locked until the password is entered (423)", locked.status === 423, `status ${locked.status}`);
  const un = await api(cBoss, "POST", "/api/admin/templates/unlock", { password: pw });
  const unlockCookie = (un.headers.get("set-cookie") ?? "").match(/nl_master_unlock=[^;]+/)?.[0];
  check("Templates: the master admin unlocks with their password", un.status === 200 && !!unlockCookie, `status ${un.status} ${JSON.stringify(un.json)}`);
  if (unlockCookie) cBoss += `; ${unlockCookie}`;
  const t = await api(cBoss, "GET", `/api/admin/templates/${encodeURIComponent(tpl.stamp)}`);
  check("Templates: current template downloads as an .xlsx (master admin)", t.status === 200 && t.buf[0] === 0x50 && t.buf[1] === 0x4b, `status ${t.status}`);
  const l3 = (await api(cBoss, "POST", `/api/admin/templates`, { action: "start", name: "x.xlsx", size: 20 })).json;
  check("Templates: upload link handed out (old uploads tidied)", !!l3?.url, JSON.stringify(l3));
  const up3 = await fetch(l3.url, { method: "PUT", headers: l3.headers, body: new Blob([new TextEncoder().encode("not a workbook at all")]) });
  check("Templates: browser upload to the link works", up3.ok, `${up3.status}`);
  const c3 = await api(cBoss, "POST", `/api/admin/templates`, { action: "check", path: l3.path, name: "x.xlsx" });
  check("Templates: a non-workbook is refused and removed", c3.status === 400 && !(await inStore("templates", l3.path)), `status ${c3.status} ${JSON.stringify(c3.json)}`);

  // 5. deleting the Test project removes its stored workbooks
  const gone = await api(cBoss, "DELETE", `/api/admin/projects/${P}`);
  check("Delete project: its R0 workbook is removed from storage", gone.status === 200 && !(await inStore("versions", v?.xlsx_path ?? "x")), `status ${gone.status} ${JSON.stringify(gone.json)}`);
  if (gone.status === 200) P = null;
} catch (e) {
  failed++; console.error("FAIL", e?.message ?? e);
} finally {
  if (P) {
    const { data: vs } = await admin.from("versions").select("xlsx_path").eq("project_id", P);
    const { data: fs } = await admin.from("files").select("path").eq("project_id", P);
    if (vs?.length) await admin.storage.from("versions").remove(vs.map((x) => x.xlsx_path).filter(Boolean));
    if (fs?.length) await admin.storage.from("files").remove(fs.map((x) => x.path));
    for (const t of ["files", "versions", "activity", "project_members"]) await admin.from(t).delete().eq("project_id", P);
    await admin.from("email_outbox").delete().ilike("subject", `%Storage check ${stamp}%`);
    await admin.from("projects").delete().eq("id", P);
  }
  for (const id of made) await admin.auth.admin.deleteUser(id);
  console.log(failed ? `${failed} of ${total} storage checks FAILED` : `all ${total} storage checks passed`);
}
