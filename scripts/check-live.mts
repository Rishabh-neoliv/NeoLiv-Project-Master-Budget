// Checks live editing (migration 0010, user 2026-12-04: "like a shared Google doc") against the real Supabase project
// and the running app:
//   npm run dev   (in another terminal), then:
//   npx jiti scripts/check-live.mts [http://localhost:3000]
//   * private channels: the team joins its project's channel, an outsider and a signed-out visitor can't; any signed-in
//     person hears the "app" channel, a signed-out visitor doesn't, and nobody but the database sends on it
//   * presence (who is here, which box) and what someone types reach the others
//   * the database announces a save on the project's channel and on "app"
//   * two people autosaving different fields (and rates) at the same moment: nothing is lost
//   * quick saves by one person are one history line; typing a field back to where it was removes it
// Creates throwaway accounts (Rishabh's address with a +tag, random password; no email is sent) and a throwaway Demo
// project, and deletes them all again.
import { randomBytes } from "node:crypto";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { rateCellFor, rateIndex, type Model } from "../lib/budget";

process.loadEnvFile(".env.local");
const base = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const pw = randomBytes(18).toString("base64url") + "Aa1";
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
let failed = 0, total = 0;
const check = (label: string, ok: boolean, extra = "") => { total++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || !extra ? "" : `  (${extra})`}`); if (!ok) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (test: () => boolean, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await sleep(100); } return test(); };

const stamp = Date.now().toString(36);
const made: string[] = [];
let projectId: string | null = null;
const clients: SupabaseClient[] = [];

const person = async (tag: string) => {
  const email = `rishabh.soni.ext+live-${tag}-${stamp}@neoliv.in`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: `Live check ${tag}` } });
  if (error) throw error;
  made.push(data.user.id);
  // a browser-like client (live channels) and the app's cookies (API calls)
  const client = createClient(url, pub, { auth: { persistSession: false } });
  clients.push(client);
  const { error: e1 } = await client.auth.signInWithPassword({ email, password: pw });
  if (e1) throw e1;
  await client.realtime.setAuth();
  const jar = new Map<string, string>();
  const c = createServerClient(url, pub, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)) } });
  const { error: e2 } = await c.auth.signInWithPassword({ email, password: pw });
  if (e2) throw e2;
  return { id: data.user.id, email, client, cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; ") };
};
const put = async (cookie: string, path: string, body: unknown) => {
  const res = await fetch(base + path, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
// a send the server refuses: some versions answer { success: false }, others throw "Unauthorized"
const tries = async (send: () => Promise<{ success: boolean }>) => { try { return (await send()).success ? "sent" : "refused"; } catch (e) { return `refused (${e instanceof Error ? e.message : e})`; } };
const join = (client: SupabaseClient, topic: string, opts: Record<string, unknown> = {}) => new Promise<{ ch: RealtimeChannel; status: string }>((resolve) => {
  const ch = client.channel(topic, { config: { private: true, ...opts } });
  const t = setTimeout(() => resolve({ ch, status: "TIMED_OUT" }), 10000);
  ch.subscribe((s) => { if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") { clearTimeout(t); resolve({ ch, status: s }); } });
});

try {
  const { data: tpl } = await admin.from("templates").select("stamp, model").eq("is_current", true).single();
  const m = { ...(tpl!.model as Model), stamp: tpl!.stamp } as Model;
  const fields = m.sections.flatMap((s) => s.fields).filter((f) => f.kind === "number" && !f.group);
  const [f1, f2] = [fields[0]!.cell, fields[1]!.cell];
  const loc = m.defaults.C8;
  const refs = rateIndex(m).map((r) => rateCellFor(r, loc)).filter((x): x is string => !!x);
  const [r1, r2] = [refs[0]!, refs[1]!];

  const a = await person("a"), b = await person("b"), c = await person("outsider");
  const { data: p, error } = await admin.from("projects").insert({ name: `Live check ${stamp}`, region: "NCR", template: tpl!.stamp, kind: "test" }).select("id").single();
  if (error) throw error;
  projectId = p.id;
  const { error: tErr } = await admin.from("project_members").insert([a, b].map((u) => ({ project_id: p.id, user_id: u.id, dept: "BD", access: "edit" })));
  if (tErr) throw tErr;
  const topic = `project:${p.id}`;

  // ---------------------------------------------------------------- who may join
  const A = await join(a.client, topic, { presence: { key: "a", enabled: true }, broadcast: { self: false } });
  const B = await join(b.client, topic, { presence: { key: "b", enabled: true }, broadcast: { self: false } });
  check("team members join their project's live channel", A.status === "SUBSCRIBED" && B.status === "SUBSCRIBED", `${A.status} / ${B.status}`);
  const C = await join(c.client, topic);
  check("an outsider can't join the project's live channel", C.status === "CHANNEL_ERROR", C.status);
  const anon = createClient(url, pub, { auth: { persistSession: false } });
  clients.push(anon);
  const N = await join(anon, topic);
  check("a signed-out visitor can't join the project's live channel", N.status === "CHANNEL_ERROR", N.status);
  const appB = await join(b.client, "app");
  check("a signed-in person hears the app channel", appB.status === "SUBSCRIBED", appB.status);
  const appN = await join(anon, "app");
  check("a signed-out visitor can't hear the app channel", appN.status === "CHANNEL_ERROR", appN.status);
  const appC = await join(c.client, "app");
  const fake = await tries(() => appC.ch.httpSend("changed", { table: "projects" }));
  check("nobody but the database sends on the app channel", fake.startsWith("refused"), fake);
  const sneak = await tries(() => c.client.channel(topic, { config: { private: true } }).httpSend("values", { kind: "inputs", values: { [f1]: 1 }, by: c.id }));
  check("an outsider can't send what they type to the project's channel", sneak.startsWith("refused"), sneak);

  // ---------------------------------------------------------------- presence and typing
  await A.ch.track({ key: "a", id: a.id, name: "Live check a", tab: "assumptions", field: f1, since: Date.now() });
  const seenA = await until(() => Object.values(B.ch.presenceState<{ id: string; field: string }>()).flat().some((h) => h.id === a.id && h.field === f1));
  check("the others see who is here and which box they're in", seenA);
  const got: unknown[] = [];
  B.ch.on("broadcast", { event: "values" }, ({ payload }) => got.push(payload));
  await A.ch.send({ type: "broadcast", event: "values", payload: { kind: "inputs", values: { [f1]: 4321 }, by: a.id } });
  check("what someone types reaches the others before it is saved", await until(() => got.some((x) => (x as { values: Record<string, number> }).values?.[f1] === 4321), 4000));

  // ---------------------------------------------------------------- the database announces saves
  const heard = { project: 0, app: 0 };
  B.ch.on("broadcast", { event: "changed" }, () => heard.project++);
  appB.ch.on("broadcast", { event: "changed" }, () => heard.app++);
  await sleep(300);
  const s1 = await put(a.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f1]: 11 } });
  check("a draft autosave goes through", s1.status === 200, `${s1.status} ${JSON.stringify(s1.body)}`);
  check("the save is announced on the project's channel", await until(() => heard.project > 0));
  check("the save is announced on the app channel", await until(() => heard.app > 0));

  // ---------------------------------------------------------------- one history line for quick saves
  const before = (m.defaults as Record<string, unknown>)[f1] ?? null;
  await put(a.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f1]: 12 } });
  await put(a.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f1]: 13 } });
  const { data: lines } = await admin.from("activity").select("by, details").eq("project_id", p.id);
  const mineLines = (lines ?? []).filter((l) => l.by === a.id);
  const ch1 = (mineLines[0]?.details as { changes?: { cell: string; from: unknown; to: unknown }[] } | null)?.changes ?? [];
  check("three quick saves are one history line", mineLines.length === 1, `${mineLines.length} lines`);
  check("the line keeps the first 'from' and the latest 'to'", ch1.length === 1 && ch1[0]!.cell === f1 && String(ch1[0]!.from ?? "") === String(before ?? "") && ch1[0]!.to === 13, JSON.stringify(ch1));
  await put(a.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f1]: before } });
  const { count: left } = await admin.from("activity").select("id", { count: "exact", head: true }).eq("project_id", p.id).eq("by", a.id);
  check("typing a field back to where it started removes the line", left === 0, `${left} left`);

  // ---------------------------------------------------------------- two people saving at once
  const results: number[] = [];
  for (let i = 1; i <= 5; i++) {
    const [x, y] = await Promise.all([
      put(a.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f1]: 100 + i } }),
      put(b.cookie, `/api/projects/${p.id}/draft`, { inputs: { [f2]: 200 + i } }),
    ]);
    results.push(x.status, y.status);
  }
  const { data: after } = await admin.from("projects").select("inputs, rates").eq("id", p.id).single();
  const ins = after!.inputs as Record<string, unknown>;
  check("two people autosaving different fields at once: every save goes through", results.every((s) => s === 200), results.join(","));
  check("…and neither undoes the other", ins[f1] === 105 && ins[f2] === 205, `${f1}=${ins[f1]} ${f2}=${ins[f2]}`);
  const [ra, rb] = await Promise.all([
    put(a.cookie, `/api/projects/${p.id}/rates`, { set: { [r1]: 123.5 } }),
    put(b.cookie, `/api/projects/${p.id}/rates`, { set: { [r2]: 456.5 } }),
  ]);
  const { data: after2 } = await admin.from("projects").select("rates").eq("id", p.id).single();
  const rates = after2!.rates as Record<string, number>;
  check("two people changing different rates at once: both kept", ra.status === 200 && rb.status === 200 && rates[r1] === 123.5 && rates[r2] === 456.5, `${ra.status}/${rb.status} ${JSON.stringify(rates)}`);
  const back = await put(a.cookie, `/api/projects/${p.id}/rates`, { set: { [r1]: null } });
  const { data: after3 } = await admin.from("projects").select("rates").eq("id", p.id).single();
  check("a rate set to empty goes back to the master rate, the other stays", back.status === 200 && !(r1 in (after3!.rates as object)) && (after3!.rates as Record<string, number>)[r2] === 456.5, JSON.stringify(after3!.rates));
} catch (err) {
  failed++;
  console.log("FAIL the check stopped:", err instanceof Error ? err.message : err);
} finally {
  for (const cl of clients) await cl.removeAllChannels();
  if (projectId) await admin.from("projects").delete().eq("id", projectId);
  for (const id of made) await admin.auth.admin.deleteUser(id);
  console.log(`\n${total - failed}/${total} passed${failed ? `, ${failed} FAILED` : ""}. Throwaway accounts and project deleted.`);
  process.exit(failed ? 1 : 0);
}
