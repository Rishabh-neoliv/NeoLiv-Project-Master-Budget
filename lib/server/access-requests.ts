// "Ask an admin for access" (migration 0011; user, 2026-12-04): the open requests a staff member may answer. A request
// from someone who already has an account follows who may see that person (canSeeProfile: regional admins don't see
// requests from admins). Read with the secret key: the table has no policies.
import "server-only";
import type { AccessRequest } from "@/lib/access";
import type { Member } from "@/lib/members";
import { canSeeProfile, type Role } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";

export async function openAccessRequests(viewer: { role: Role; master: boolean }, members?: Member[]): Promise<AccessRequest[]> {
  if (viewer.role === "member") return [];
  const db = createAdminClient();
  const { data: rows, error } = await db.from("access_requests").select("id, email, name, note, created_at").eq("status", "open").order("created_at", { ascending: false }).limit(100);
  if (error || !rows?.length) return []; // before migration 0011 there are none
  const emails = [...new Set(rows.map((r) => (r.email as string).toLowerCase()))];
  const { data: people } = await db.from("profiles").select("id, name, email, is_admin, is_master").in("email", emails);
  const byEmail = new Map((people ?? []).map((p) => [(p.email as string).toLowerCase(), p]));
  const memberById = new Map((members ?? []).map((m) => [m.id, m]));
  return rows.flatMap((r): AccessRequest[] => {
    const p = byEmail.get((r.email as string).toLowerCase());
    if (p && !canSeeProfile(viewer, p)) return [];
    const m = p ? memberById.get(p.id as string) : undefined;
    const status = m?.status === "removed" ? "removed" : m?.status === "invited" ? "invited" : "active";
    return [{
      id: r.id as string, email: r.email as string, name: r.name as string, note: r.note as string, createdAt: r.created_at as string,
      person: p ? { id: p.id as string, name: (p.name as string) || (r.name as string), status } : null,
    }];
  });
}
