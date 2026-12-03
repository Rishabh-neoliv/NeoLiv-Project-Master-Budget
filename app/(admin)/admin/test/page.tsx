// Admin panel → Demo projects (admins only). Demo projects can be deleted; they stay Test for good.
import { adminOrRedirect } from "@/lib/server/admin-guard";
import { ProjectsList } from "../projects-list";

export default async function TestProjects() {
  await adminOrRedirect();
  return <ProjectsList kind="test" title="Demo projects" canDelete
    intro="Projects for trying things out. Only the people on a demo project's team (and admins) can see it; its emails go to that team as usual. A Demo project stays a Demo project, and can be deleted with everything in it." />;
}
