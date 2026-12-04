// POST /api/admin/access-requests/:id { action: "approve" | "decline", reason? }   admins and regional admins answer
// an "Ask an admin for access" request (user, 2026-12-04). Letting the person in is done first with the usual buttons
// (Restore for a removed member, Invite for someone new; their own checks and role activity apply). "approve" then
// closes the request, and is refused while that email still can't sign in. "decline" closes it without letting them
// in. Both are recorded in role activity. No email is sent.
import { z } from "zod";
import { canSeeProfile } from "@/lib/roles";
import { requireStaff } from "@/lib/server/admin";
import { audit } from "@/lib/server/audit";
import { errorResponse, HttpError, readJson } from "@/lib/server/data";

const Body = z.object({ action: z.enum(["approve", "decline"]), reason: z.string().trim().max(500).optional() });

export async function POST(req: Request, ctx: RouteContext<"/api/admin/access-requests/[id]">) {
  try {
    const { id } = await ctx.params;
    const { db, me } = await requireStaff();
    const body = Body.parse(await readJson(req));
    const gone = new HttpError(404, "This request was already answered.");
    const { data: r } = await db.from("access_requests").select("*").eq("id", id).maybeSingle();
    if (!r || r.status !== "open") throw gone;
    const { data: p } = await db.from("profiles").select("*").ilike("email", r.email).maybeSingle();
    if (p && !canSeeProfile({ role: me.role, master: me.is_master }, p)) throw gone;

    if (body.action === "approve") {
      if (!p) throw new HttpError(400, `${r.name || r.email} has no account yet. Use Invite to add them first.`);
      const { data: u } = await db.auth.admin.getUserById(p.id);
      if (p.removed_at || (u?.user?.banned_until && new Date(u.user.banned_until) > new Date())) throw new HttpError(400, `${p.name} is still removed. Restore them first.`);
    }
    const { data: hit, error } = await db.from("access_requests")
      .update({ status: body.action === "approve" ? "approved" : "declined", decided_by: me.id, decided_at: new Date().toISOString() })
      .eq("id", id).eq("status", "open").select("id");
    if (error) throw new HttpError(400, error.message);
    if (!hit?.length) throw new HttpError(409, "Someone else answered this request a moment ago.");
    await audit(db, {
      actor: me, target: p ? { id: p.id, name: p.name, email: p.email } : { id: "", name: r.name, email: r.email },
      kind: body.action === "approve" ? "member" : "invite",
      action: body.action === "approve" ? "Access request approved" : "Access request declined",
      before: { request: "open" }, after: { request: body.action === "approve" ? "approved" : "declined" },
      reason: body.reason ?? null, detail: r.note || null,
    });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Invalid request" }, { status: 400 });
    return errorResponse(err);
  }
}
