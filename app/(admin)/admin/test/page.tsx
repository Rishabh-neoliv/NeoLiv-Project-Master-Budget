// Admin panel → Demo projects (admins and master admins only), in two views (user, 2026-12-03):
//   Projects  the list; Demo projects can be deleted, and stay Demo (kind "test") for good
//   Report    (?view=report) Budget summary and Workflow over Demo projects only, apart from the Live Reports page
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { adminOrRedirect } from "@/lib/server/admin-guard";
import { ProjectsList } from "../projects-list";
import { DemoReport } from "./demo-report";

const INTRO = "Projects for trying things out. Only the people on a demo project's team (and admins) can see it; its emails go to that team as usual. A Demo project stays a Demo project, and can be deleted with everything in it.";

function Tabs({ report }: { report: boolean }) {
  const cls = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-medium ${on ? "bg-brand text-accent-ink" : "text-soft hover:bg-well hover:text-ink"}`;
  return (
    <nav aria-label="Demo projects view" className="flex flex-wrap items-center gap-2">
      <Link href="/admin/test" aria-current={!report ? "page" : undefined} className={cls(!report)}>Projects</Link>
      <Link href="/admin/test?view=report" aria-current={report ? "page" : undefined} className={cls(report)}>Report</Link>
    </nav>
  );
}

export default async function TestProjects({ searchParams }: PageProps<"/admin/test">) {
  await adminOrRedirect();
  const report = (await searchParams).view === "report";
  if (!report) return <ProjectsList kind="test" title="Demo projects" canDelete intro={INTRO} tabs={<Tabs report={false} />} />;
  return (
    <div className="grid gap-6">
      <PageHeader title="Demo projects" description="Report over Demo projects only. They never count in the Live Reports. Read-only; each table opens under its charts and downloads as a CSV for Excel." />
      <Tabs report />
      <DemoReport />
    </div>
  );
}
