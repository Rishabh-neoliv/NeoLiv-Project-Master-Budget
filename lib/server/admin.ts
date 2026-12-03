// Admin and regional admin powers on the server (lib/roles.ts has the full list).
//   requireAdmin  admins only: master templates, Demo projects, admin and regional admin roles, removing admins
//   requireStaff  admins and regional admins: the Admin panel's Overview, Team members and Live projects
import "server-only";
import { isStaff } from "@/lib/roles";
import { HttpError, requireUser } from "./data";

export async function requireAdmin() {
  const ctx = await requireUser();
  if (ctx.me.role !== "admin") throw new HttpError(403, "Only an admin can do this.");
  return ctx;
}

export async function requireStaff() {
  const ctx = await requireUser();
  if (!isStaff(ctx.me.role)) throw new HttpError(403, "Only an admin or regional admin can do this.");
  return ctx;
}
