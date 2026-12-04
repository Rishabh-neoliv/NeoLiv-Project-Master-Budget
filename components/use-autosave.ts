"use client";
// Autosave (user, 2026-12-04: no Save button, like a shared Google doc). Your changes are kept here until saved; about
// a second after you stop typing they are sent (only the fields you changed: the server lays them over the latest
// saved copy, so people editing at once never undo each other). One save at a time; what you type while one is on its
// way goes in the next. A save that fails because others were saving, the server was busy or the connection dropped is
// tried again every 5 s; one the server refuses (the draft was frozen, say) waits until you change something. Closing
// or leaving the page sends what is left.
// `scope` is the master template the page shows: changes are keyed by its cells, so when the draft moves to another
// template (rows can move, 2026-12-04) the changes not saved yet are dropped instead of landing in the wrong boxes, and
// the server refuses a save from a page still on the old one (412).
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

export type SaveState = "saved" | "pending" | "saving" | "error";
export interface Autosave<V> {
  /** your changes not saved yet */
  mine: Record<string, V>;
  change: (diff: Record<string, V>) => void;
  /** save now (waits for one on its way); false if it couldn't be saved */
  flush: () => Promise<boolean>;
  state: SaveState;
  error: string | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function drop<V>(cur: Record<string, V>, sent: Record<string, V>) {
  const next = { ...cur };
  for (const [k, v] of Object.entries(sent)) if (k in next && same(next[k], v)) delete next[k];
  return next;
}

export function useAutosave<V>(url: string, enabled: boolean, opts: { scope: string; body: (sent: Record<string, V>) => unknown; onSaved: (sent: Record<string, V>) => void }): Autosave<V> {
  const [mine, setMine] = useState<Record<string, V>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ msg: string; retry: boolean } | null>(null);
  const mineRef = useRef<Record<string, V>>({});
  // the draft moved to another template: what wasn't saved belongs to the old boxes
  const [scope, setScope] = useState(opts.scope);
  if (scope !== opts.scope) {
    setScope(opts.scope);
    if (Object.keys(mine).length) setError({ msg: "The draft was moved to a new master template, so your last changes weren't saved. Please make them again.", retry: false });
    else setError(null);
    setMine({});
  }
  useEffect(() => { mineRef.current = {}; }, [scope]);
  const optsRef = useRef(opts);
  useEffect(() => { optsRef.current = opts; });
  const flight = useRef<Promise<boolean> | null>(null);

  const flush = useCallback(async (): Promise<boolean> => {
    while (flight.current) await flight.current;
    const sent = mineRef.current;
    if (!Object.keys(sent).length) return true;
    const run = (async () => {
      setSaving(true);
      try {
        const res = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(optsRef.current.body(sent)) });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) { setError({ msg: out.error || "Couldn't save.", retry: res.status === 409 || res.status >= 500 }); return false; }
        setError(null);
        mineRef.current = drop(mineRef.current, sent);
        setMine((cur) => drop(cur, sent));
        optsRef.current.onSaved(sent);
        return true;
      } catch {
        setError({ msg: "No connection. Your changes are kept and saved when it's back.", retry: true });
        return false;
      } finally { setSaving(false); }
    })();
    flight.current = run;
    try { return await run; } finally { flight.current = null; }
  }, [url]);

  const change = useCallback((diff: Record<string, V>) => {
    mineRef.current = { ...mineRef.current, ...diff };
    setMine((cur) => ({ ...cur, ...diff }));
    setError((e) => (e && !e.retry ? null : e));
  }, []);

  // about a second after the last change (5 s after a failed try)
  const auto = useEffectEvent(() => { void flush(); });
  useEffect(() => {
    if (!enabled || !Object.keys(mine).length || (error && !error.retry)) return;
    const t = setTimeout(auto, error ? 5000 : 1000);
    return () => clearTimeout(t);
  }, [mine, error, enabled]);

  // leaving the page (or this tab of it): send what is left, even as the page closes
  useEffect(() => {
    const out = () => {
      const sent = mineRef.current;
      if (enabled && Object.keys(sent).length) void fetch(url, { method: "PUT", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(optsRef.current.body(sent)) }).catch(() => {});
    };
    window.addEventListener("pagehide", out);
    return () => { window.removeEventListener("pagehide", out); out(); };
  }, [url, enabled]);

  const pending = Object.keys(mine).length > 0;
  return { mine, change, flush, state: error ? "error" : saving ? "saving" : pending ? "pending" : "saved", error: error?.msg ?? null };
}
