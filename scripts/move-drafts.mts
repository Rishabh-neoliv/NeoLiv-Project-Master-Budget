// Moves every open draft onto the current master template, exactly as each project's "Move to the new template"
// button does (app/api/projects/[id]/template/route.ts): inputs carried by field name, project rates by sheet + item,
// a line in the project's Activity. Frozen revisions are never touched. Written for the 3 Dec 2026 workbook (user,
// 2026-12-04: "make everything according to the new excel", all open drafts, recorded as done by them).
//   npx jiti scripts/move-drafts.mts --by <email>                  dry run: what would move, totals before and after
//   npx jiti scripts/move-drafts.mts --by <email> --apply          moves them
//   npx jiti scripts/move-drafts.mts --file "<workbook.xlsx>"      dry run against a workbook not uploaded yet
// Prints project names and totals only; the workbook (real rates) never goes into git.
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { migrateInputs, migrateRates, snapshot, type Model } from "../lib/budget";
import { buildModel, parseWorkbook, type TplModel } from "../lib/template-import";
import { pickV2Form, v2Base } from "../lib/template-forms";
import { anchorChanges } from "../lib/template-import";
import { hasDraft, type Status } from "../lib/workflow";

process.loadEnvFile(".env.local");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const apply = process.argv.includes("--apply"), file = arg("--file"), byEmail = arg("--by");
if (apply && file) throw new Error("--apply moves onto the current template only (upload the workbook first).");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });

const models = new Map<string, Model>();
const load = async (stamp: string) => {
  if (!models.has(stamp)) {
    const { data, error } = await db.from("templates").select("stamp, model").eq("stamp", stamp).single();
    if (error || !data) throw new Error(`template ${stamp}: ${error?.message ?? "missing"}`);
    models.set(stamp, { ...(data.model as Model), stamp: data.stamp } as Model);
  }
  return models.get(stamp)!;
};

let to: Model;
if (file) {
  const wb = await parseWorkbook(fs.readFileSync(file));
  const form = pickV2Form((a) => anchorChanges(a, wb));
  to = buildModel(v2Base("preview", form.rev) as unknown as TplModel, wb, path.basename(file)).model as unknown as Model;
  console.log(`dry run against ${path.basename(file)} (Project Inputs revision ${form.rev}), not uploaded`);
} else {
  const { data } = await db.from("templates").select("stamp").eq("is_current", true).single();
  to = await load(data!.stamp);
  console.log(`${apply ? "MOVING" : "dry run"}: onto the current template ${to.templateModified ?? to.stamp} (Project Inputs revision ${to.formRev ?? 1})`);
}
let by: { id: string; name: string } | null = null;
if (byEmail) {
  const { data } = await db.from("profiles").select("id, name").ilike("email", byEmail).single();
  if (!data) throw new Error(`no person with the email ${byEmail}`);
  by = data;
}
if (apply && !by) throw new Error("--apply needs --by <email>: whose name the Activity line carries");

const { data: projects } = await db.from("projects").select("id, name, status, template, inputs, rates, grand_total").order("name");
const cr = (x: unknown) => (typeof x === "number" ? `₹ ${(x / 1).toFixed(2)} Cr` : "–");
let n = 0;
for (const p of projects ?? []) {
  if (!hasDraft(p.status as Status)) { console.log(`  skip  ${p.name}: no open draft (frozen)`); continue; }
  if (p.template === to.stamp) { console.log(`  skip  ${p.name}: already on it`); continue; }
  const from = await load(p.template);
  const { inputs, moved, dropped } = migrateInputs(from, to, { ...from.defaults, ...p.inputs });
  const rates = migrateRates(from, to, p.rates || {});
  const ratesLost = Object.keys(p.rates || {}).length - Object.keys(rates).length;
  const before = snapshot(from, { ...from.defaults, ...p.inputs }, p.rates || {}).grandTotal, snap = snapshot(to, inputs, rates);
  console.log(`  move  ${p.name} (${from.templateModified ?? from.stamp}): ${moved.length} input(s) carried${dropped.length ? `, not carried: ${dropped.join(", ")}` : ""}${ratesLost ? `, ${ratesLost} project rate(s) lost` : ""}; total ${cr(before)} → ${cr(snap.grandTotal)}`);
  n++;
  if (!apply) continue;
  const { data: hit, error } = await db.from("projects").update({
    template: to.stamp, inputs, rates, rates_template: to.stamp, grand_total: snap.grandTotal, updated_by: by!.id, updated_at: new Date().toISOString(),
  }).eq("id", p.id).eq("status", p.status).eq("template", p.template).select("id");
  if (error || !hit?.length) { console.log(`        NOT moved: ${error?.message ?? "the project changed meanwhile"}`); continue; }
  await db.from("activity").insert({
    project_id: p.id, by: by!.id, dept: "Admin",
    action: `Moved the draft to the master template of ${to.templateModified ?? to.stamp}`,
    comment: [`${moved.length} input(s) carried over`, dropped.length ? `not carried (value no longer offered): ${dropped.join(", ")}` : "", ratesLost > 0 ? `${ratesLost} project rate(s) had no matching item` : ""].filter(Boolean).join("; "),
    details: { kind: "template", from: p.template, to: to.stamp, dropped },
  });
}
console.log(`\n${n} draft(s) ${apply ? "moved" : "would move"}.`);
process.exit(0);
