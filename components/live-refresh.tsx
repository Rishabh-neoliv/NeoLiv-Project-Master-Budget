"use client";
// On every signed-in page (both layouts): listens on the "app" live channel (migration 0010) and refreshes the page's
// data when anything changes, so lists, dashboards, counts and the bell are current without pressing reload. A project
// page refreshes on its own project's channel instead (components/use-project-live.ts), so changes to other projects
// don't reload it. Refreshing keeps whatever you are typing: only the server's data is fetched again.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CHANGED_EVENT, openChannel, REFRESH_EVENT, refreshSoon } from "@/lib/live";

export function LiveRefresh() {
  const router = useRouter();

  useEffect(() => {
    const go = () => router.refresh();
    window.addEventListener(REFRESH_EVENT, go);
    return () => window.removeEventListener(REFRESH_EVENT, go);
  }, [router]);

  useEffect(() => openChannel("app", {}, (ch) => ch
    .on("broadcast", { event: "changed" }, () => {
      window.dispatchEvent(new Event(CHANGED_EVENT));
      // (read when it happens: usePathname would hold up the page while it loads)
      if (!/^\/projects\/[0-9a-f-]{36}/i.test(window.location.pathname)) refreshSoon();
    })
    .subscribe()), []);
  return null;
}
