"use client";
// A project page's live channel, "project:<id>" (migration 0010: only people who may see the project join it), like
// a shared Google doc (user, 2026-12-04):
//   - who has the project open, on which tab, and which box each person is in (Supabase presence);
//   - a box is held by whoever went into it first: for everyone else it is read-only, outlined in that person's colour
//     with their name, until they leave it, close the page or stop typing for 2 minutes;
//   - what people type reaches the others as they type (broadcast), before it is saved, so totals move for everyone;
//   - "this project changed" from the database after every save refreshes the page (lib/live.ts refreshSoon).
// If the channel can't be joined (no connection, or migration 0010 not run yet) the page still works and saves; it
// just doesn't show the others live.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { openChannel, refreshSoon } from "@/lib/live";

export interface Here {
  /** one per open page (a person may have the project open twice) */
  key: string;
  id: string;
  name: string;
  tab: string;
  /** the box they are in: an input cell ("C8", "Additional Inputs!C6") or a rate cell ("Roadworks!F10") */
  field: string | null;
  /** when they went into it (ms): the first one in holds it */
  since: number;
}
export type Values = Record<string, unknown>;
type Listener = (values: Values, by: string) => void;

export interface Live {
  status: "connecting" | "live" | "off";
  /** everyone else with the project open */
  here: Here[];
  /** boxes held by someone else: read-only for you */
  locks: Map<string, Here>;
  /** you went into a box (or left it: null) */
  focus: (field: string | null) => void;
  /** you typed: keeps your hold on the box (2 minutes without typing let it go) */
  touch: () => void;
  setTab: (tab: string) => void;
  /** what you typed, for the others to see straight away (sent at most every 150 ms) */
  send: (kind: "inputs" | "rates", values: Values) => void;
  listen: (kind: "inputs" | "rates", fn: Listener) => () => void;
}

const IDLE_MS = 2 * 60_000;

export function useProjectLive(projectId: string, me: { id: string; name: string }, initialTab: string): Live {
  const [status, setStatus] = useState<Live["status"]>("connecting");
  const [all, setAll] = useState<Here[]>([]);
  const [key] = useState(() => `${me.id}:${Math.random().toString(36).slice(2, 10)}`);
  const ch = useRef<RealtimeChannel | null>(null);
  const joined = useRef(false);
  const mine = useRef<Here>({ key, id: me.id, name: me.name, tab: initialTab, field: null, since: 0 });
  // the box you are in (kept while idle, so typing again takes it back)
  const focused = useRef<string | null>(null);
  const lastTyped = useRef(0);
  const listeners = useRef(new Map<string, Set<Listener>>());
  const outbox = useRef(new Map<string, Values>());
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const track = useCallback(() => { if (joined.current) void ch.current?.track({ ...mine.current }); }, []);

  useEffect(() => {
    const close = openChannel(`project:${projectId}`, { presence: { key, enabled: true }, broadcast: { self: false } }, (c) => {
    ch.current = c;
    c.on("presence", { event: "sync" }, () => {
      const state = c.presenceState<Here>();
      setAll(Object.values(state).flatMap((metas) => metas.slice(-1)).filter((h) => h && h.key));
    })
      .on("broadcast", { event: "values" }, ({ payload }) => {
        const p = payload as { kind?: string; values?: Values; by?: string };
        if (!p?.kind || !p.values || !p.by) return;
        for (const fn of listeners.current.get(p.kind) ?? []) fn(p.values, p.by);
      })
      .on("broadcast", { event: "changed" }, () => refreshSoon())
      .subscribe((s) => {
        if (s === "SUBSCRIBED") { joined.current = true; setStatus("live"); void c.track({ ...mine.current }); }
        else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") { joined.current = false; setStatus("off"); }
      });
    });
    // let go of a box after 2 minutes without typing
    const idle = setInterval(() => {
      if (mine.current.field && Date.now() - lastTyped.current > IDLE_MS) { mine.current = { ...mine.current, field: null, since: 0 }; track(); }
    }, 15_000);
    return () => {
      clearInterval(idle);
      joined.current = false;
      ch.current = null;
      close();
    };
  }, [projectId, key, track]);

  const focus = useCallback((field: string | null) => {
    focused.current = field;
    if (field) lastTyped.current = Date.now();
    if (mine.current.field === field) return;
    mine.current = { ...mine.current, field, since: field ? Date.now() : 0 };
    track();
  }, [track]);
  const touch = useCallback(() => {
    lastTyped.current = Date.now();
    if (focused.current && mine.current.field !== focused.current) {
      mine.current = { ...mine.current, field: focused.current, since: Date.now() };
      track();
    }
  }, [track]);
  const setTab = useCallback((tab: string) => {
    if (mine.current.tab === tab) return;
    mine.current = { ...mine.current, tab, field: null, since: 0 };
    track();
  }, [track]);
  const send = useCallback((kind: "inputs" | "rates", values: Values) => {
    outbox.current.set(kind, { ...outbox.current.get(kind), ...values });
    sendTimer.current ??= setTimeout(() => {
      sendTimer.current = null;
      const c = ch.current;
      for (const [k, v] of outbox.current) if (c && joined.current) void c.send({ type: "broadcast", event: "values", payload: { kind: k, values: v, by: me.id } });
      outbox.current.clear();
    }, 150);
  }, [me.id]);
  const listen = useCallback((kind: string, fn: Listener) => {
    const set = listeners.current.get(kind) ?? new Set<Listener>();
    set.add(fn);
    listeners.current.set(kind, set);
    return () => { set.delete(fn); };
  }, []);

  const here = useMemo(() => all.filter((h) => h.key !== key), [all, key]);
  // a box is held by whoever went in first (you included); everyone else gets it read-only
  const locks = useMemo(() => {
    const first = new Map<string, Here>();
    for (const h of all) if (h.field && (!first.has(h.field) || h.since < first.get(h.field)!.since)) first.set(h.field, h);
    return new Map([...first].filter(([, h]) => h.key !== key));
  }, [all, key]);

  return { status, here, locks, focus, touch, setTab, send, listen };
}
