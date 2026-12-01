// Files on a project. The browser uploads straight to private storage with a one-time link (so large files
// don't pass through the app's server, which Vercel limits to 4.5 MB), then tells the API the upload is done.
//
// POST /api/projects/:id/files { action: "start", name, size, type }   -> { path, url, headers }  (one-time upload link)
// POST /api/projects/:id/files { action: "done", path, name, size, type } -> the file row; a Master Budget
//      workbook is read exactly at this point (no AI)
// Only office documents, drawings, images and archives are taken, and the contents must match the name
// (lib/file-types.ts); a refused upload is removed from storage again.
import { z } from "zod";
import { errorResponse, HttpError, readJson, loadModel, requireMember } from "@/lib/server/data";
import { exactIfBudgetWorkbook } from "@/lib/server/extract";
import { ALLOWED_TEXT, allowedName, contentProblem } from "@/lib/file-types";
import { getFile, removeFiles, uploadLink } from "@/lib/server/storage";

const MAX_FILE_MB = 50;
const Start = z.object({ action: z.literal("start"), name: z.string().trim().min(1).max(200), size: z.number().int().positive(), type: z.string().max(200) });
const Done = z.object({ action: z.literal("done"), path: z.string().min(1), name: z.string().trim().min(1).max(200), size: z.number().int().nonnegative(), type: z.string().max(200) });

const safeName = (n: string) => n.replace(/[^\w.\-() ]+/g, "_").replace(/\s+/g, " ").slice(-120);

export async function POST(req: Request, ctx: RouteContext<"/api/projects/[id]/files">) {
  try {
    const { id } = await ctx.params;
    const { db, me, project, deptLabel } = await requireMember(id);
    const body = z.discriminatedUnion("action", [Start, Done]).parse(await readJson(req));

    if (body.action === "start") {
      if (!allowedName(body.name)) throw new HttpError(400, `“${body.name}” isn't a file type the Files tab takes (${ALLOWED_TEXT}).`);
      if (body.size > MAX_FILE_MB * 1024 * 1024) throw new HttpError(400, `Files can be up to ${MAX_FILE_MB} MB.`);
      const path = `${id}/${crypto.randomUUID()}/${safeName(body.name)}`;
      return Response.json(await uploadLink("files", path, body.type));
    }

    if (!body.path.startsWith(`${id}/`)) throw new HttpError(400, "That upload belongs to another project.");
    const { bytes } = await getFile("files", body.path, "The upload didn't arrive. Try again.").catch((e: unknown) => { throw e instanceof HttpError && e.status === 404 ? new HttpError(400, e.message) : e; });
    const problem = contentProblem(body.name, bytes);
    if (problem) { await removeFiles("files", [body.path]); throw new HttpError(400, problem); }
    const m = await loadModel(project.template);
    const exact = await exactIfBudgetWorkbook(m, bytes, body.name);

    const { data: file, error } = await db.from("files").insert({
      project_id: id, rev: null, name: body.name, path: body.path, size: bytes.byteLength, content_type: body.type,
      kind: exact ? "budget_excel" : "document", uploaded_by: me.id,
      extraction_status: exact ? "done" : "none", extraction: exact, extracted_at: exact ? new Date().toISOString() : null,
    }).select("*").single();
    if (error) throw new HttpError(400, error.message);
    await db.from("activity").insert({ project_id: id, by: me.id, dept: deptLabel, action: `Uploaded ${body.name}`, rev: project.last_rev === null ? 0 : null });
    return Response.json({ file });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: err.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    return errorResponse(err);
  }
}
