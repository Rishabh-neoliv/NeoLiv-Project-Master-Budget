"use client";
// The Rates tab: the master Excel's rate for every item at this project's location, and the project's own
// rates where they differ, with the workbook's Consideration for each line (Water Supply, Electrical, OSBL). Anyone on
// the project's team changes them while a draft is open. Like the Project Inputs tab (user, 2026-12-04) they save by
// themselves about a second after you stop typing, others see what you type as you type it, and a rate box someone
// else is in is read-only for you, outlined in their colour.
import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { SaveState } from "@/components/save-state";
import { useAutosave } from "@/components/use-autosave";
import type { Live } from "@/components/use-project-live";
import { refreshSoon } from "@/lib/live";
import { NumInput } from "@/components/num-input";
import { crore, inr, isNum, masterRate, rateCellFor, rateIndex, snapshot, type CellValue, type Model } from "@/lib/budget";
import { tint, type Authored } from "@/lib/changes";
import { consideration } from "@/lib/sheet-links";
import { fmtDateTime } from "@/lib/dates";

// an id for a sheet's section, for the quick links ("Signage + Furniture" → "rates-signage-furniture")
const sheetId = (sheet: string) => "rates-" + sheet.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

interface Props {
  projectId: string;
  model: Model;
  inputs: Record<string, CellValue>;
  saved: Record<string, number>;
  editable: boolean;
  label: string;          // "R1 draft", "R2"
  who: string;            // who can change them, for people who can't
  /** who last changed each rate in this revision, in their colour (lib/changes.ts) */
  authors?: Map<string, Authored>;
  live?: Live;
  /** rate boxes someone else is in: read-only here */
  locks?: Map<string, { name: string; colour: string }>;
}

type Rate = number | null;
type Recent = Record<string, { v: Rate; at: number }>;
// a rate change: a number, or null for "back to the master rate"
const put = (o: Record<string, number>, ref: string, v: Rate) => { if (v === null) delete o[ref]; else o[ref] = v; };

export function RatesTab({ projectId, model: m, inputs, saved, editable, label, who, authors, live, locks }: Props) {
  const [q, setQ] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  // the saved rates; rates just saved or being typed by someone else, on top until the saved copy has them; your own
  // changes not saved yet, on top of all
  const [recent, setRecent] = useState<Recent>({});
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setRecent((r) => {
      const keep = Object.entries(r).filter(([ref, x]) => (x.v === null ? ref in saved : saved[ref] !== x.v));
      return keep.length === Object.keys(r).length ? r : Object.fromEntries(keep);
    });
  }
  const autosave = useAutosave<Rate>(`/api/projects/${projectId}/rates`, editable, {
    scope: m.stamp,
    body: (sent) => ({ set: sent, template: m.stamp }),
    onSaved: (sent) => { const now = Date.now(); setRecent((r) => ({ ...r, ...Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, { v, at: now }])) })); refreshSoon(); },
  });
  const rates = useMemo(() => {
    const out = { ...saved };
    for (const [ref, x] of Object.entries(recent)) put(out, ref, x.v);
    for (const [ref, v] of Object.entries(autosave.mine)) put(out, ref, v);
    return out;
  }, [saved, recent, autosave.mine]);
  const dirty = Object.keys(autosave.mine).length > 0;
  // what others type shows straight away; never saved, it stops showing after 20 s
  const listen = live?.listen;
  useEffect(() => listen?.("rates", (values) => {
    const now = Date.now();
    setRecent((r) => ({ ...r, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { v: typeof v === "number" ? v : null, at: now }])) }));
  }), [listen]);
  useEffect(() => {
    const t = setInterval(() => setRecent((r) => {
      const now = Date.now(), keep = Object.entries(r).filter(([, x]) => now - x.at < 30_000);
      return keep.length === Object.keys(r).length ? r : Object.fromEntries(keep);
    }), 5000);
    return () => clearInterval(t);
  }, []);
  const change = (ref: string, v: Rate) => {
    autosave.change({ [ref]: v });
    live?.send("rates", { [ref]: v });
    live?.touch();
  };

  const loc = inputs.C8;
  const bySheet = useMemo(() => {
    const out = new Map<string, { item: string; uom: string; ref: string; note: string }[]>();
    for (const r of rateIndex(m)) {
      const ref = rateCellFor(r, loc);
      if (ref) out.set(r.sheet, [...(out.get(r.sheet) ?? []), { item: r.item, uom: r.uom, ref, note: consideration(m, r.sheet, r.row) }]);
    }
    return out;
  }, [m, loc]);
  const savedTotal = useMemo(() => snapshot(m, inputs, saved).grandTotal, [m, inputs, saved]);
  const liveTotal = useMemo(() => snapshot(m, inputs, rates).grandTotal, [m, inputs, rates]);
  const delta = isNum(liveTotal) && isNum(savedTotal) ? liveTotal - savedTotal : null;
  const fmt = (x: number | null | undefined) => (isNum(x) ? inr(x, Number.isInteger(x) ? 0 : 2) : "–");
  const ql = q.trim().toLowerCase();

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid gap-4">
        <section className="grid gap-2 rounded-xl border border-line bg-sheet p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="min-w-56 flex-1 bg-sheet" placeholder="Find an item, e.g. GSB, Kerb, HT Panel" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an item" />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only project rates</label>
          </div>
          <p className="text-sm text-soft">{String(loc)} rates from the master Excel (template of {m.templateModified as string ?? m.stamp}). {editable ? "Type a project rate to replace the master rate for this project only; leave it empty to use the master rate." : who}</p>
          {/* jump to a sheet; the count is how many project rates it has */}
          <nav aria-label="Rate sheets" className="flex flex-wrap gap-1.5 pt-1">
            {[...bySheet].map(([sheet, rows]) => {
              const n = rows.filter((r) => r.ref in rates).length;
              return (
                <a key={sheet} href={`#${sheetId(sheet)}`} className={`rounded-full border px-2.5 py-0.5 text-sm ${n ? "border-amber/50 bg-amber-soft text-amber" : "border-line text-soft hover:border-brand hover:text-brand"}`}>
                  {sheet}{n ? ` · ${n} project rate${n > 1 ? "s" : ""}` : ""}
                </a>
              );
            })}
          </nav>
        </section>
        {[...bySheet].map(([sheet, rows]) => {
          const shown = rows.filter((r) => (!ql || `${sheet} ${r.item} ${r.note}`.toLowerCase().includes(ql)) && (!onlyChanged || r.ref in rates));
          if (!shown.length) return null;
          const notes = rows.some((r) => r.note);
          return (
            <section key={sheet} id={sheetId(sheet)} className="grid scroll-mt-4 gap-2 rounded-xl border border-line bg-sheet p-4">
              <h3 className="text-lg font-semibold">{sheet}</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <thead className="bg-well text-left text-xs uppercase tracking-wide text-soft"><tr><th className="px-3 py-2">Item</th>{notes && <th className="px-3 py-2">Consideration</th>}<th className="px-3 py-2">UOM</th><th className="px-3 py-2 text-right">Master rate (₹)</th><th className="px-3 py-2 text-right">Project rate (₹)</th><th className="w-16" /></tr></thead>
                  <tbody>
                    {shown.map((r) => {
                      const master = masterRate(m, r.ref), mine = rates[r.ref], changed = r.ref in rates, a = authors?.get(r.ref), lock = locks?.get(r.ref);
                      const money = (v: CellValue) => (isNum(v) ? fmt(v) : "master");
                      return (
                        <tr key={r.ref} style={a ? tint(a.by.colour) : undefined} className={`border-t border-line ${changed && !a ? "bg-amber-soft/50" : ""}`}
                          title={a ? `${a.by.name} · ${fmtDateTime(a.at)}: ${money(a.from)} → ${money(a.to)}${a.count > 1 ? ` (changed ${a.count} times)` : ""}` : undefined}>
                          {/* a project rate: an amber bar at the row's left edge, besides the tint */}
                          <td className={`border-l-4 px-3 py-2 ${changed ? "border-l-amber" : "border-l-transparent"}`}>{r.item || "(unnamed)"}{a && <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium" style={{ color: a.by.colour }}><span aria-hidden className="size-2 rounded-full" style={{ background: a.by.colour }} />{a.by.name}</span>}</td>
                          {notes && <td className="max-w-72 px-3 py-2 text-sm text-soft">{r.note}</td>}
                          <td className="px-3 py-2 text-sm text-soft">{r.uom}</td>
                          <td className="px-3 py-2 text-right">{fmt(master)}</td>
                          <td className="w-40 px-3 py-1.5 text-right">
                            {editable ? (
                              <>
                              <NumInput data-cell={r.ref} disabled={!!lock} aria-label={`Project rate for ${r.item}`} placeholder={isNum(master) ? "Use master" : "no rate"}
                                title={lock ? `${lock.name} is changing this` : isNum(master) ? `Empty: the master rate (${fmt(master)}) is used` : undefined}
                                style={lock ? { outline: `2px solid ${lock.colour}`, outlineOffset: 1 } : undefined}
                                className={`h-9 w-full rounded-md border bg-sheet px-2.5 text-right placeholder:italic ${changed ? "border-amber font-semibold" : "border-input"}`} value={changed ? String(mine) : ""}
                                onValue={(text) => {
                                  const raw = text.trim(), n = Number(raw);
                                  change(r.ref, raw === "" || !Number.isFinite(n) || (isNum(master) && Math.abs(n - master) < 1e-9) ? null : n);
                                }} />
                              {lock && <small className="mt-0.5 flex items-center justify-end gap-1 text-xs font-medium" style={{ color: lock.colour }}><span aria-hidden className="size-2 animate-pulse rounded-full" style={{ background: lock.colour }} />{lock.name} is changing this</small>}
                              </>
                            ) : <b>{changed ? fmt(mine) : ""}</b>}
                          </td>
                          <td className="px-2 text-right">{editable && changed && !lock && <button className="text-sm text-brand hover:underline" onClick={() => change(r.ref, null)}>Reset</button>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
      <aside className="grid gap-4 lg:sticky lg:top-4">
        <section className="grid gap-3 rounded-xl border border-line bg-sheet p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-soft">Grand total – COC · {label}</div>
          <div className="text-3xl font-semibold">{crore(liveTotal)}</div>
          {dirty && delta !== null && Math.abs(delta) >= 0.5 && <div className={`text-sm font-medium ${delta > 0 ? "text-bad" : "text-good"}`}>{crore(delta, true)} against the saved rates</div>}
          <dl className="grid gap-1 border-t border-line pt-3 text-sm">
            <div className="flex justify-between"><dt className="text-soft">Project rates set</dt><dd className="font-medium">{Object.keys(rates).length}</dd></div>
            <div className="flex justify-between"><dt className="text-soft">Location</dt><dd className="font-medium">{String(loc)}</dd></div>
          </dl>
        </section>
        {editable && (
          <section className="grid gap-3 rounded-xl border border-line bg-sheet p-5">
            <SaveState state={autosave.state} error={autosave.error} />
            <p className="text-sm text-soft">Rates save by themselves into the {label}, and each change is listed in Activity. It is frozen when Management approves it.</p>
          </section>
        )}
      </aside>
    </div>
  );
}
