// Which role activity records a viewer may read: the Members rule (canSeePerson, user, 2026-12-03) applied to the
// audit log. Left out: records about a person the viewer may not see on Members, and, for anyone but a master admin,
// any record that gives or takes away master admin or concerns the master templates lock (they would tell who the
// master admins are). Used by Roles & access → Role activity, the Settings export and a member's access history.
import "server-only";
import { canSeeProfile, type Role } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";

type Rec = { target?: string | null; target_email?: string | null; action?: string | null; before?: unknown; after?: unknown };

const aboutMaster = (r: Rec) =>
  /"role":"master"|Master admin/.test(`${JSON.stringify(r.before ?? "")}${JSON.stringify(r.after ?? "")}`) || /master templates/i.test(r.action ?? "");

/** A filter for audit records, for this viewer. */
export async function auditFilter(viewer: { role: Role; master: boolean }) {
  if (viewer.role === "admin" && viewer.master) return () => true;
  const { data: people } = await createAdminClient().from("profiles").select("id, email, is_admin, is_master");
  const hidden = (people ?? []).filter((p) => !canSeeProfile(viewer, p));
  const ids = new Set(hidden.map((p) => p.id as string)), emails = new Set(hidden.map((p) => String(p.email ?? "").toLowerCase()));
  return (r: Rec) => !(r.target && ids.has(r.target)) && !emails.has(String(r.target_email ?? "").toLowerCase()) && !aboutMaster(r);
}
