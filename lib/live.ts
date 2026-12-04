"use client";
// Live updates in the browser (user, 2026-12-04: "when something changes it should change for everyone at the same
// time without refreshing"). The database announces every change on private Supabase Realtime channels (migration
// 0010): "app" (something changed somewhere: lists, dashboards and the bell refresh) and "project:<id>" (this project
// changed; plus who has it open and what they type, components/use-project-live.ts). Every listener asks for a page
// refresh through refreshSoon(), so a burst of changes is one refresh every couple of seconds at most, and none
// while the tab is hidden (it catches up when you come back). components/live-refresh.tsx does the refreshing.
import { createClient } from "@/lib/supabase/client";

/** fired on window when the page should fetch its data again (components/live-refresh.tsx calls router.refresh) */
export const REFRESH_EVENT = "neoliv:refresh";
/** fired on window when anything changed anywhere (the bell reloads its list) */
export const CHANGED_EVENT = "neoliv:changed";

let client: ReturnType<typeof createClient> | null = null;
export const liveClient = () => (client ??= createClient());

const GAP = 2500;
let lastRun = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let missed = false;

/** Ask for a page refresh: now if none ran in the last 2.5 s, else at the end of that gap; while the tab is hidden,
 *  when it is shown again. */
export function refreshSoon() {
  if (typeof window === "undefined" || timer) return;
  timer = setTimeout(() => {
    timer = null;
    if (document.hidden) { missed = true; return; }
    lastRun = Date.now();
    window.dispatchEvent(new Event(REFRESH_EVENT));
  }, Math.max(0, lastRun + GAP - Date.now()));
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && missed) { missed = false; refreshSoon(); }
  });
}

// Closing a channel finishes later, and until then Supabase hands back that same (closing) channel for its topic. So a
// channel is opened only once the previous one on the same topic has closed (React opens, closes and reopens effects
// in development, and a page can move from one project to another).
type Channel = ReturnType<ReturnType<typeof createClient>["channel"]>;
const closing = new Map<string, Promise<unknown>>();
/** Open a private live channel: `setup` adds the listeners and subscribes. Returns the function that closes it. */
export function openChannel(topic: string, config: Record<string, unknown>, setup: (ch: Channel) => void) {
  const sb = liveClient();
  let ch: Channel | null = null, cancelled = false;
  void (closing.get(topic) ?? Promise.resolve()).then(() => {
    if (cancelled) return;
    ch = sb.channel(topic, { config: { private: true, ...config } });
    setup(ch);
  });
  return () => {
    cancelled = true;
    if (!ch) return;
    const done = sb.removeChannel(ch).catch(() => {}).finally(() => { if (closing.get(topic) === done) closing.delete(topic); });
    closing.set(topic, done);
  };
}

/** a person's colour when they aren't in the page's own colour list (lib/changes.ts colours) */
export function colourFor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `var(--who-${(h % 8) + 1})`;
}
