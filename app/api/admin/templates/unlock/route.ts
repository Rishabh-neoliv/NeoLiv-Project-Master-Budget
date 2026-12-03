// Master admins: open the master templates for 15 minutes by re-entering their own password (lib/server/master.ts).
// POST   /api/admin/templates/unlock  { password }   unlocks (a signed, http-only cookie)
// DELETE /api/admin/templates/unlock                 locks again now
import { z } from "zod";
import { errorResponse, readJson } from "@/lib/server/data";
import { lock, unlock } from "@/lib/server/master";

const Body = z.object({ password: z.string().min(1, "Enter your password.").max(200) });

export async function POST(req: Request) {
  try {
    const { password } = Body.parse(await readJson(req));
    const until = await unlock(password);
    return Response.json({ ok: true, until });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: err.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    return errorResponse(err);
  }
}

export async function DELETE() {
  try {
    await lock();
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
