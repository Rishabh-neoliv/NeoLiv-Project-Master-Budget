// POST /api/projects/:id/kind { kind: "live" | "test", password? }   move a project between Demo and Live (both ways).
// Master admins only, after re-entering their sign-in password (the same 15-minute unlock as Master templates,
// lib/server/master.ts; user, 2026-12-04). Everything moves with it: team, revisions, history, files. What changes is
// who sees it and what's allowed: a Live project shows to its region's regional admins and in Reports and can't be
// deleted; a Demo one is seen only by its team and admins and can be deleted. A line goes into the project's Activity.
import { z } from "zod";
import { KIND_NAME, kindOf } from "@/lib/roles";
import { errorResponse, HttpError, readJson, requireUser } from "@/lib/server/data";
import { unlock, unlockedUntil } from "@/lib/server/master";

const Body = z.object({ kind: z.enum(["live", "test"]), password: z.string().max(200).optional() });

export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/kind">) {
  try {
    const { id } = await ctx.params;
    const { db, me } = await requireUser();
    const { kind, password } = Body.parse(await readJson(req));
    if (!me.is_master) throw new HttpError(403, "Only a master admin can move a project between Demo and Live.");
    const { data: p } = await db.from("projects").select("id, name, kind").eq("id", id).maybeSingle();
    if (!p) throw new HttpError(404, "Project not found.");
    const from = kindOf(p);
    if (from === kind) throw new HttpError(400, `${p.name} is already a ${KIND_NAME[kind]} project.`);
    if (!(await unlockedUntil(me.id))) {
      if (!password) throw new HttpError(423, "Confirm it with your password.");
      await unlock(password);
    }
    const { data: hit, error } = await db.from("projects").update({ kind }).eq("id", id).eq("kind", from).select("id");
    if (error) throw new HttpError(400, error.message);
    if (!hit?.length) throw new HttpError(409, "Someone moved this project a moment ago. Reload to see it.");
    await db.from("activity").insert({
      project_id: id, by: me.id, dept: "Master admin",
      action: `Moved from ${KIND_NAME[from]} projects to ${KIND_NAME[kind]} projects`,
      details: { kind: "project_kind", from, to: kind },
    });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Invalid request" }, { status: 400 });
    return errorResponse(err);
  }
}
