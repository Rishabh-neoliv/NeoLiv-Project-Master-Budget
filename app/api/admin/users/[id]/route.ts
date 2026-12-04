// For one member. Who may do what follows the role hierarchy (lib/roles.ts):
// POST /api/admin/users/:id  { action: "link" }             a fresh link to set their password (lost or expired invite).
//                                                            Admins get the link back for anyone; regional admins for
//                                                            ordinary members. Otherwise it can only be emailed to
//                                                            someone who hasn't signed in yet (a link signs whoever
//                                                            opens it in as that person).
// Admins (anyone but themselves) and regional admins (ordinary members only):
// POST /api/admin/users/:id  { action: "remove" }           they can no longer sign in (their history stays)
// POST /api/admin/users/:id  { action: "restore" }          they can sign in again
// Admins only:
// POST /api/admin/users/:id  { action: "make_admin" }       they become an admin too (there can be several)
// POST /api/admin/users/:id  { action: "remove_admin" }     they become an ordinary member (also on yourself); there
//                                                            is always at least one admin left
// POST /api/admin/users/:id  { action: "make_subadmin", region: "NCR" }  they become a regional admin for that region (one
//                                                         region each, picked when made: user, 2026-11-26)
// POST /api/admin/users/:id  { action: "set_region", region: "MMR" }      move a regional admin to another region
// POST /api/admin/users/:id  { action: "remove_subadmin" }  they become an ordinary member
// POST /api/admin/users/:id  { action: "delete", confirm: "<their email>" }   delete a removed member permanently
//                                                         (user, 2026-12-04): their sign-in and profile go; their team
//                                                         places are dropped; the work they did stays without their
//                                                         name ("Former member"); role activity keeps it (it stores names)
// POST /api/admin/users/:id  { action: "set_role", role, region?, reason?, password? }
//                                                         role "master" = master admin (migration 0009): only a master
//                                                         admin gives it or takes it away, confirmed with their own
//                                                         password, and at least one master admin stays   the role pop-up: member / regional admin (with
//                                                         its region) / admin in one step; at least one admin stays
// Every action, and every refused attempt, goes into the read-only audit log (lib/server/audit.ts, migration 0008).
import { z } from "zod";
import { errorResponse, HttpError, readJson, requireUser } from "@/lib/server/data";
import { sendInvite } from "@/lib/server/email";
import { mailProvider } from "@/lib/server/mailer";
import { appUrlFor, linkFor } from "@/lib/server/links";
import { audit } from "@/lib/server/audit";
import { canSeeProfile, isMasterOf, MASTER_NAME, REGIONS, regionsOf, roleOf, ROLE_NAME, type Role } from "@/lib/roles";
import { unlock, unlockedUntil } from "@/lib/server/master";

const Body = z.object({
  action: z.enum(["link", "remove", "restore", "make_admin", "remove_admin", "make_subadmin", "remove_subadmin", "set_region", "set_role", "delete"]),
  /** "delete": their email, typed to confirm */
  confirm: z.string().max(320).optional(),
  region: z.enum(REGIONS).optional(),
  role: z.enum(["member", "subadmin", "admin", "master"]).optional(),
  reason: z.string().trim().max(300).optional(),
  password: z.string().max(200).optional(),
});
// a role as the audit log shows it: "Regional admin (MMR)", "Master admin"
const roleView = (role: Role, regions: string[], master = false) => (master ? { role: "master", label: MASTER_NAME } : { role, label: ROLE_NAME[role] + (role === "subadmin" && regions.length ? ` (${regions.join(", ")})` : "") });
const ACTION_NAME: Record<string, string> = {
  link: "Sign-up link sent", remove: "Member removed", restore: "Member restored", make_admin: "Role changed", remove_admin: "Role changed",
  make_subadmin: "Role changed", remove_subadmin: "Role changed", set_region: "Region changed", set_role: "Role changed",
  delete: "Member deleted permanently",
};

export async function POST(req: Request, ctx: RouteContext<"/api/admin/users/[id]">) {
  // for recording a refused attempt
  let tried: { db: Awaited<ReturnType<typeof requireUser>>["db"]; me: { id: string; name: string }; target: { id: string; name: string; email: string } | null; action: string; reason?: string } | null = null;
  try {
    const { id } = await ctx.params;
    const { db, me } = await requireUser();
    const { action, region, role, reason, password, confirm } = Body.parse(await readJson(req));
    tried = { db, me, target: { id, name: "", email: "" }, action, reason };
    if (id === me.id && action !== "remove_admin") throw new HttpError(400, "That's your own account.");
    const { data: person } = await db.from("profiles").select("*").eq("id", id).single();
    // someone you may not see on Members can't be acted on either (canSeePerson): "not found", as for no one
    if (!person || !canSeeProfile({ role: me.role, master: me.is_master }, person)) throw new HttpError(404, "Member not found.");
    tried.target = { id, name: person.name, email: person.email };
    const theirs = roleOf(person), theirsMaster = isMasterOf(person), wasRole = roleView(theirs, regionsOf(person), theirsMaster);
    // master admin is given and taken away only by a master admin, who confirms it with their own password
    const masterGate = async () => {
      if (!me.is_master) throw new HttpError(403, `Only a master admin can ${theirsMaster ? `change ${person.name}'s role (a master admin)` : "make someone a master admin"}.`);
      if (!(await unlockedUntil(me.id))) {
        if (!password) throw new HttpError(400, "Confirm it with your password.");
        await unlock(password);
      }
    };
    const otherMasters = async () => (await db.from("profiles").select("id", { count: "exact", head: true }).eq("is_master", true).neq("id", id)).count ?? 0;
    const target = tried.target;
    const log = (kind: "role" | "member" | "invite", after: unknown, before: unknown = wasRole) => audit(db, { actor: me, target, kind, action: ACTION_NAME[action], before, after, reason });
    // a regional admin manages ordinary members only; everything about admins and regional admins stays with admins
    const manages = me.role === "admin" || (me.role === "subadmin" && theirs === "member");
    if (["remove", "restore"].includes(action) && !manages)
      throw new HttpError(403, me.role === "subadmin" ? `${person.name} is ${theirs === "admin" ? "an admin" : "a regional admin"}. Only an admin can do this.` : "Only an admin or regional admin can do this.");
    if (["make_admin", "remove_admin", "make_subadmin", "remove_subadmin", "set_region", "set_role"].includes(action) && me.role !== "admin") throw new HttpError(403, "Only an admin can change roles.");
    if (action === "delete" && me.role !== "admin") throw new HttpError(403, "Only an admin can delete someone permanently.");
    const { data: { user } } = await db.auth.admin.getUserById(id);
    if (!user) throw new HttpError(404, "Member not found.");
    const removed = !!user.banned_until && new Date(user.banned_until) > new Date();

    if (action === "delete") {
      // admins only, removed people only, confirmed with their email (user, 2026-12-04)
      if (theirs === "admin") throw new HttpError(400, `${person.name} is an admin. Remove their admin role and remove them first.`);
      if (!removed && !person.removed_at) throw new HttpError(400, `Remove ${person.name} first. Only removed people can be deleted permanently.`);
      if ((confirm ?? "").trim().toLowerCase() !== String(person.email).toLowerCase()) throw new HttpError(400, `Type ${person.email} to confirm.`);
      // the work they did stays, without their name (as scripts/delete-user.mjs)
      for (const [table, col] of [["activity", "by"], ["versions", "frozen_by"], ["projects", "created_by"], ["projects", "updated_by"], ["files", "uploaded_by"]] as const) {
        const { error } = await db.from(table).update({ [col]: null }).eq(col, id);
        if (error) throw new HttpError(500, `Couldn't clear their name from ${table}: ${error.message}. Nothing was deleted.`);
      }
      const { error: tErr } = await db.from("project_members").delete().eq("user_id", id);
      if (tErr) throw new HttpError(500, `Couldn't drop their team places: ${tErr.message}`);
      await log("member", null, { status: "removed", email: person.email, role: wasRole.label });
      const { error } = await db.auth.admin.deleteUser(id); // the profile goes with it
      if (error) throw new HttpError(500, error.message);
      return Response.json({ ok: true });
    }
    if (action === "link") {
      // links are sent by admins and regional admins only (user, 2026-11-27: ordinary members no longer invite people)
      if (me.role === "member") throw new HttpError(403, "Only an admin or regional admin can send sign-up links.");
      if (removed) throw new HttpError(400, `${person.name} is removed. An admin can restore them.`);
      // everyone else can only have it emailed to the person themselves, and only before they've signed in
      if (!manages) {
        if (user.last_sign_in_at) throw new HttpError(403, `${person.name} has already signed in. If they've forgotten their password, they can use “Forgot password?” on the sign-in page.`);
        if (!mailProvider()) throw new HttpError(400, "Email isn't set up, so an admin has to send the link.");
      }
      // "recovery" works whether or not they used their first invite: it signs them in to set a password
      const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email: person.email });
      if (error) throw new HttpError(400, error.message);
      const link = linkFor(appUrlFor(req), data.properties.hashed_token, "recovery");
      const emailed = await sendInvite({ to: person.email, name: person.name, from: me.name, link, again: true });
      if (!manages && !emailed) throw new HttpError(500, "The email couldn't be sent. Ask an admin to send the link.");
      await log("invite", { emailed }, null);
      return Response.json({ link: manages ? link : undefined, emailed, via: mailProvider() });
    }
    if (action === "set_role") {
      if (!role) throw new HttpError(400, "Pick the new role.");
      if (removed) throw new HttpError(400, `${person.name} is removed. Restore them first.`);
      if (role === "subadmin" && !region) throw new HttpError(400, "Pick the region they'll handle as regional admin.");
      const regions = role === "subadmin" ? [region!] : [];
      const toMaster = role === "master", asRole: Role = toMaster ? "admin" : role;
      if (asRole === theirs && toMaster === theirsMaster && regions.join() === regionsOf(person).join()) return Response.json({ ok: true, unchanged: true });
      if (toMaster || theirsMaster) await masterGate();
      if (theirsMaster && !toMaster && !(await otherMasters())) throw new HttpError(400, "There has to be at least one master admin. Make another admin a master admin first.");
      if (theirs === "admin" && asRole !== "admin") {
        const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("is_admin", true).neq("id", id);
        if (!count) throw new HttpError(400, "There has to be at least one admin. Make someone else admin first.");
      }
      // is_master only when it changes (the column exists once migration 0009 is run)
      const { error } = await db.from("profiles").update({ is_admin: asRole === "admin", is_subadmin: asRole === "subadmin", regions, ...(toMaster || theirsMaster ? { is_master: toMaster } : {}) }).eq("id", id);
      if (error) throw new HttpError(400, error.message.includes("is_master") ? "Run supabase/migrations/0009_master_admin.sql in Supabase first." : error.message);
      await log("role", roleView(asRole, regions, toMaster));
      return Response.json({ ok: true });
    }
    if (action === "make_admin" || action === "make_subadmin") {
      if (removed) throw new HttpError(400, `${person.name} is removed. Restore them first.`);
      if (action === "make_subadmin" && theirs === "admin") throw new HttpError(400, `${person.name} is an admin. Remove their admin role first.`);
      // one role at a time: an admin isn't also flagged regional admin
      if (action === "make_subadmin" && !region) throw new HttpError(400, "Pick the region they'll handle.");
      const { error } = await db.from("profiles").update(action === "make_admin" ? { is_admin: true, is_subadmin: false, regions: [] } : { is_subadmin: true, regions: [region] }).eq("id", id);
      if (error) throw new HttpError(400, error.message);
      await log("role", action === "make_admin" ? roleView("admin", []) : roleView("subadmin", [region!]));
      return Response.json({ ok: true });
    }
    if (action === "set_region") {
      if (theirs !== "subadmin") throw new HttpError(400, `${person.name} isn't a regional admin.`);
      if (!region) throw new HttpError(400, "Pick a region.");
      const { error } = await db.from("profiles").update({ regions: [region] }).eq("id", id);
      if (error) throw new HttpError(400, error.message.includes("regions") ? "Run supabase/migrations/0007_subadmin_regions.sql in Supabase first." : error.message);
      await log("role", roleView("subadmin", [region]));
      return Response.json({ ok: true });
    }
    if (action === "remove_subadmin") {
      if (theirs !== "subadmin") throw new HttpError(400, `${person.name} isn't a regional admin.`);
      const { error } = await db.from("profiles").update({ is_subadmin: false }).eq("id", id);
      if (error) throw new HttpError(400, error.message);
      await db.from("profiles").update({ regions: [] }).eq("id", id); // a later regional admin role starts with none
      await log("role", roleView("member", []));
      return Response.json({ ok: true });
    }
    if (action === "remove_admin") {
      if (theirs !== "admin") throw new HttpError(400, `${person.name} isn't an admin.`);
      const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("is_admin", true).neq("id", id);
      if (!count) throw new HttpError(400, "There has to be at least one admin. Make someone else admin first.");
      if (theirsMaster) {
        await masterGate();
        if (!(await otherMasters())) throw new HttpError(400, "There has to be at least one master admin. Make another admin a master admin first.");
      }
      const { error } = await db.from("profiles").update({ is_admin: false, ...(theirsMaster ? { is_master: false } : {}) }).eq("id", id);
      if (error) throw new HttpError(400, error.message);
      await log("role", roleView("member", []));
      return Response.json({ ok: true });
    }
    if (action === "remove" && theirs === "admin") throw new HttpError(400, `${person.name} is an admin. Remove their admin role first.`);
    const { error } = await db.auth.admin.updateUserById(id, { ban_duration: action === "remove" ? "876000h" : "none" });
    if (error) throw new HttpError(400, error.message);
    // signed out at once (user, 2026-12-04): removed_at is checked on every page and API call (proxy.ts), the change
    // reaches their open page over the live channel, and their sign-ins end. Best effort before migration 0011.
    const { error: flagErr } = await db.from("profiles").update({ removed_at: action === "remove" ? new Date().toISOString() : null }).eq("id", id);
    if (flagErr) console.error("removed_at:", flagErr.message);
    if (action === "remove") { const { error: sErr } = await db.rpc("end_sessions", { uid: id }); if (sErr) console.error("end_sessions:", sErr.message); }
    await log("member", { status: action === "remove" ? "removed" : "active" }, { status: removed ? "removed" : "active" });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Invalid request" }, { status: 400 });
    // a refused attempt (not allowed) is recorded too
    if (tried && err instanceof HttpError && err.status === 403)
      await audit(tried.db, { actor: tried.me, target: tried.target, kind: ["link"].includes(tried.action) ? "invite" : ["remove", "restore", "delete"].includes(tried.action) ? "member" : "role", action: ACTION_NAME[tried.action] ?? tried.action, reason: tried.reason, status: "failed", detail: err.message });
    return errorResponse(err);
  }
}
