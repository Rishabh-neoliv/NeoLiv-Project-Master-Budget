// Administration → Members (was "Team members"; user, 2026-12-03): onboard people, send sign-up links, remove or restore access, make or remove admins
// and regional admins. Regional admins come here too, with the buttons for ordinary members only (lib/roles.ts).
import { staffOrRedirect } from "@/lib/server/admin-guard";
import { openAccessRequests } from "@/lib/server/access-requests";
import { inviteProjects, listMembers } from "@/lib/server/members";
import { authSettings, microsoftReady } from "@/lib/server/setup-status";
import { UsersAdmin } from "./users-admin";
import { PageHeader } from "@/components/page-header";

export default async function MembersPage() {
  const me = await staffOrRedirect();
  const [members, settings, projects] = await Promise.all([listMembers(me), authSettings(), inviteProjects(me)]);
  const requests = await openAccessRequests(me, members);

  return (
    <div className="grid max-w-[1400px] gap-6">
      <PageHeader title="Members" description={<>Onboard people here: only admins and regional admins invite people. Who works on which project, and in which department, is set on each project&apos;s Team tab.{me.role === "admin" ? " There can be several admins and regional admins." : " As regional admin you can send sign-up links to, remove and restore ordinary members; admins and regional admins are managed by an admin."}</>} />
      <UsersAdmin members={members} microsoft={microsoftReady(settings)} meId={me.id} role={me.role} master={me.master} projects={projects} requests={requests} />
    </div>
  );
}
