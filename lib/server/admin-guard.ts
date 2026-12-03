// For Admin panel pages: who may open them (lib/roles.ts). Anyone else goes back to their overview.
//   staffOrRedirect  admins and regional admins (Overview, Team members, Live projects)
//   adminOrRedirect  admins only (Demo projects, Settings)
//   masterOrRedirect master admins only (Master templates; the page also asks for their password: lib/server/master.ts)
import "server-only";
import { redirect } from "next/navigation";
import { isMasterOf, isStaff, regionsOf, roleOf, type Role } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";

export interface PanelUser { id: string; name: string; email: string; role: Role; regions: string[]; master: boolean }

async function me(): Promise<PanelUser> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub as string | undefined;
  if (!uid) redirect("/login");
  // "*": is_subadmin exists only after migration 0006
  const { data: p } = await supabase.from("profiles").select("*").eq("id", uid).single();
  return { id: uid, name: p?.name ?? "", email: p?.email ?? "", role: roleOf(p), regions: regionsOf(p), master: isMasterOf(p) };
}

export async function staffOrRedirect() {
  const m = await me();
  if (!isStaff(m.role)) redirect("/overview");
  return m;
}

export async function adminOrRedirect() {
  const m = await me();
  if (m.role !== "admin") redirect(m.role === "subadmin" ? "/admin" : "/overview");
  return m;
}

/** Master templates: master admins only (migration 0009); other admins go to the dashboard. */
export async function masterOrRedirect() {
  const m = await adminOrRedirect();
  if (!m.master) redirect("/admin");
  return m;
}
