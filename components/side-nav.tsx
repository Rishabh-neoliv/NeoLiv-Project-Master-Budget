"use client";
// The one menu, on every page (user, 2026-11-27: no separate "app" and "Admin panel"). Two sections:
//   My work         everyone: My overview, Projects, My profile; Demo projects for regional admins and members on one
//   Administration  admins: Admin dashboard, Team members, Live and Demo projects, Master templates (master admins), Reports,
//                   Roles & access, Settings; regional admins: Admin dashboard, Team members, Live projects, Reports,
//                   Roles & access. Ordinary members don't see it (people are invited by admins and regional admins only).
// Who may open each page is still checked on the server (lib/server/admin-guard.ts, lib/roles.ts).
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { BarChart3, FlaskConical, FolderKanban, Layers, LayoutDashboard, LayoutGrid, Settings, ShieldCheck, UserRound, Users, type LucideIcon } from "lucide-react";
import type { Role } from "@/lib/roles";

type Item = [href: string, label: string, Icon: LucideIcon, who: "all" | "staff" | "admin" | "master" | "demo"];
const MY_WORK: Item[] = [
  ["/overview", "My overview", LayoutGrid, "all"],
  ["/projects", "Projects", FolderKanban, "all"],
  // regional admins and members on a Demo project's team (admins have Administration → Demo projects)
  ["/projects?show=demo", "Demo projects", FlaskConical, "demo"],
  ["/profile", "My profile", UserRound, "all"],
];
const ADMIN: Item[] = [
  ["/admin", "Admin dashboard", LayoutDashboard, "staff"],
  ["/admin/members", "Team members", Users, "staff"],
  ["/admin/live", "Live projects", FolderKanban, "staff"],
  ["/admin/test", "Demo projects", FlaskConical, "admin"],
  ["/admin/templates", "Master templates", Layers, "master"],
  ["/admin/reports", "Reports", BarChart3, "staff"],
  ["/admin/access", "Roles & access", ShieldCheck, "staff"],
  ["/admin/settings", "Settings", Settings, "admin"],
];

export function SideNav({ role, master, demo }: { role: Role; master: boolean; demo: boolean }) {
  const path = usePathname();
  const showDemo = useSearchParams().get("show") === "demo";
  const allowed = ([, , , who]: Item) => who === "all" || (who === "staff" && role !== "member") || (who === "admin" && role === "admin")
    || (who === "master" && role === "admin" && master) || (who === "demo" && role !== "admin" && demo);
  const on = (href: string) => {
    if (href === "/projects?show=demo") return path === "/projects" && showDemo;
    if (href === "/projects") return (path === "/projects" && !showDemo) || path.startsWith("/projects/");
    return href === "/admin" ? path === "/admin" : path === href || path.startsWith(href + "/");
  };
  const link = ([href, label, Icon]: Item) => (
    <Link key={href} href={href} aria-current={on(href) ? "page" : undefined}
      className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm ${on(href) ? "bg-white/15 font-semibold text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}>
      <Icon className="size-4 shrink-0" aria-hidden />{label}
    </Link>
  );
  const admin = ADMIN.filter(allowed);
  const heading = "hidden px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#7fd9c6] md:block";
  return (
    // narrow screens: one row that scrolls sideways (the sections divided by a thin line); md+: a column
    <nav aria-label="Menu" className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 md:mx-0 md:grid md:items-stretch md:gap-5 md:overflow-visible md:px-0">
      <div className="flex gap-1 md:grid">
        <p className={heading}>My work</p>
        {MY_WORK.filter(allowed).map(link)}
      </div>
      {admin.length > 0 && <>
        <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-white/20 md:hidden" />
        <div className="flex gap-1 md:grid">
          <p className={heading}>Administration</p>
          {admin.map(link)}
        </div>
      </>}
    </nav>
  );
}
