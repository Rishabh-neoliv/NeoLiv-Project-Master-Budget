// The history line for an autosave (user, 2026-12-04: the draft and the rates save themselves while you type).
// Saving every second would bury the Activity tab under one-field lines, so a person's saves of the same kind (draft
// inputs of one revision, or rates) that follow each other within 10 minutes, with nothing else in between, are one
// line: each field keeps its first "from" and its latest "to", and a field typed back to where it started drops out
// (a line left with no changes goes). "Who changed what" (lib/changes.ts) reads these lines, so it stays right.
import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;
export type Change = { cell: string; label: string; from: unknown; to: unknown };

const MERGE_MINUTES = 10;
const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");

export async function recordEdit(db: Db, o: {
  projectId: string; by: string; dept: string; rev: number | null;
  /** "draft" (inputs; the line carries the revision) or "rates" */
  kind: "draft" | "rates";
  changes: Change[];
  /** draft only: where applied values came from (a file); such a save always gets its own line */
  source?: string | null;
  action: (changes: Change[]) => string;
  comment?: (changes: Change[]) => string;
}) {
  const details = (changes: Change[]) => (o.kind === "rates" ? { changes, kind: "rates" } : { changes, source: o.source ?? null });
  if (!o.changes.length && !o.source) return;
  const { data: last } = await db.from("activity").select("id, by, at, rev, action, details").eq("project_id", o.projectId)
    .order("at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  const d = (last?.details ?? null) as { changes?: Change[]; kind?: string; source?: string | null } | null;
  const recent = !!last && Date.now() - Date.parse(last.at) < MERGE_MINUTES * 60_000;
  const sameKind = o.kind === "rates"
    ? d?.kind === "rates"
    : !d?.kind && !d?.source && !o.source && last?.rev === o.rev && String(last?.action ?? "").startsWith(`Saved R${o.rev} draft`);
  if (last && recent && last.by === o.by && sameKind && Array.isArray(d?.changes)) {
    const byCell = new Map(d.changes.map((c) => [c.cell, { ...c }]));
    for (const c of o.changes) {
      const was = byCell.get(c.cell);
      byCell.set(c.cell, was ? { ...was, to: c.to, label: c.label } : { ...c });
    }
    const changes = [...byCell.values()].filter((c) => !same(c.from, c.to));
    if (!changes.length) { await db.from("activity").delete().eq("id", last.id); return; }
    await db.from("activity").update({ at: new Date().toISOString(), action: o.action(changes), comment: o.comment?.(changes) ?? "", details: details(changes) }).eq("id", last.id);
    return;
  }
  await db.from("activity").insert({ project_id: o.projectId, by: o.by, dept: o.dept, action: o.action(o.changes), comment: o.comment?.(o.changes) ?? "", rev: o.rev, details: details(o.changes) });
}
