// PUT /api/projects/:id/rates  { set: { "Roadwork!O27": 2550, "Roadwork!O28": null, ... } }
// Project rates that replace the master Excel's rates for this project only. The working draft changes;
// frozen revisions never do. Each change is listed in the history.
// The Rates tab saves by itself about a second after you stop typing (user, 2026-12-04) and sends only the rates you
// changed (null = back to the master rate). They are laid over the rates saved at that moment, and if someone saved in
// between, the save is redone on top of theirs. Quick saves by one person are one history line (lib/server/history.ts).
import { z } from "zod";
import { inr, isNum, masterRate, rateIndex, rateName, snapshot } from "@/lib/budget";
import { errorResponse, HttpError, readJson, loadModel, requireMember } from "@/lib/server/data";
import { recordEdit, type Change } from "@/lib/server/history";
import { canEditRates, revLabel } from "@/lib/workflow";

// template: the master template the page was showing (a page on an older one is refused: its rows may have moved)
const Body = z.object({ set: z.record(z.string().regex(/^[^!]+![A-Z]+\d+$/), z.number().finite().nonnegative().nullable()), template: z.string().max(40).optional() });

export async function PUT(req: Request, ctx: RouteContext<"/api/projects/[id]/rates">) {
  try {
    const { id } = await ctx.params;
    const { db, me, project: p, myDepts, deptLabel } = await requireMember(id);
    if (!canEditRates(p.status, myDepts)) throw new HttpError(403, "Rates can be changed by the project's team while a draft is open. Start a new version first.");
    const { set, template } = Body.parse(await readJson(req));
    if (template && template !== p.template) throw new HttpError(412, "The draft was moved to a new master template. Reload the page, then change the rate again.");
    const m = await loadModel(p.template);
    const known = new Set(rateIndex(m).flatMap((r) => Object.values(r.cells)));
    const fmt = (x: unknown) => (isNum(x) ? inr(x, Number.isInteger(x) ? 0 : 2) : "master");

    let cur = p, changes: Change[] = [], total: number | null = null;
    for (let attempt = 0; ; attempt++) {
      if (attempt) {
        const { data: fresh } = await db.from("projects").select("*").eq("id", id).single();
        if (!fresh) throw new HttpError(404, "Project not found.");
        cur = { ...p, ...fresh };
        if (!canEditRates(cur.status, myDepts)) throw new HttpError(409, "The draft was frozen a moment ago, so this rate wasn't saved. Reload to see it.");
        if (cur.template !== p.template) throw new HttpError(409, "The draft was moved to a new master template a moment ago. Reload, then change the rate again.");
      }
      const saved = (cur.rates || {}) as Record<string, number>;
      const rates: Record<string, number> = { ...saved };
      // only real rate cells; a value equal to the master (or empty) means "use the master rate"
      for (const [ref, v] of Object.entries(set)) {
        if (!known.has(ref)) continue;
        if (v === null || masterRate(m, ref) === v) delete rates[ref]; else rates[ref] = v;
      }
      changes = [...new Set([...Object.keys(saved), ...Object.keys(rates)])].filter((ref) => saved[ref] !== rates[ref])
        .map((ref) => ({ cell: ref, label: rateName(m, ref), from: saved[ref] ?? masterRate(m, ref), to: rates[ref] ?? masterRate(m, ref) }));
      if (!changes.length) return Response.json({ ok: true, unchanged: true });
      const snap = snapshot(m, { ...m.defaults, ...cur.inputs }, rates);
      const { data: hit, error } = await db.from("projects").update({ rates, rates_template: m.stamp, grand_total: snap.grandTotal, updated_by: me.id, updated_at: new Date().toISOString() })
        .eq("id", id).eq("status", cur.status).eq("template", cur.template).eq("updated_at", cur.updated_at).select("id");
      if (error) throw new HttpError(400, error.message);
      if (hit?.length) { total = snap.grandTotal; break; }
      if (attempt >= 4) throw new HttpError(409, "Others are saving rates right now. Your change wasn't saved; it will be tried again.");
    }
    const summary = (c: Change[]) => c.slice(0, 12).map((x) => `${x.label}: ${fmt(x.from)} → ${fmt(x.to)}`).join("; ") + (c.length > 12 ? `; and ${c.length - 12} more` : "");
    await recordEdit(db, { projectId: id, by: me.id, dept: deptLabel, rev: null, kind: "rates", changes,
      action: (c) => `Changed ${c.length} rate(s) – ${revLabel(cur.status, cur.last_rev)} updated`, comment: summary });
    return Response.json({ ok: true, grandTotal: total });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Rates must be numbers of 0 or more." }, { status: 400 });
    return errorResponse(err);
  }
}
