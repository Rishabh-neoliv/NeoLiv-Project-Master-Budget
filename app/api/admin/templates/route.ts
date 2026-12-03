// Master admins (unlocked with their password, lib/server/master.ts): adding a new master template (the master Excel with the rates).
// POST /api/admin/templates  { action: "start", name, size }        a one-time upload address in the private bucket
// POST /api/admin/templates  { action: "check", path, name }        reads and checks the uploaded workbook (saves nothing)
// POST /api/admin/templates  { action: "add", path, name, current } checks again, then adds it (and makes it current)
import { z } from "zod";
import { contentProblem } from "@/lib/file-types";
import { getFile, listFiles, putFile, removeFiles, uploadLink, XLSX_TYPE } from "@/lib/server/storage";
import { requireMaster } from "@/lib/server/master";
import { errorResponse, HttpError, readJson } from "@/lib/server/data";
import { checkTemplate, INCOMING, makeCurrent } from "@/lib/server/templates";

const MAX_MB = 20;
const Start = z.object({ action: z.literal("start"), name: z.string().min(1).max(200), size: z.number().int().positive() });
const Check = z.object({ action: z.literal("check"), path: z.string().startsWith(INCOMING), name: z.string().min(1).max(200) });
const Add = z.object({ action: z.literal("add"), path: z.string().startsWith(INCOMING), name: z.string().min(1).max(200), current: z.boolean() });

export async function POST(req: Request) {
  try {
    const { db, me } = await requireMaster();
    const body = z.discriminatedUnion("action", [Start, Check, Add]).parse(await readJson(req));

    if (body.action === "start") {
      if (!/\.xlsx$/i.test(body.name)) throw new HttpError(400, "Upload the master workbook as an .xlsx file.");
      if (body.size > MAX_MB * 1024 * 1024) throw new HttpError(400, `The workbook can be up to ${MAX_MB} MB.`);
      // tidy up uploads that were checked but never added
      const old = await listFiles("templates", INCOMING.slice(0, -1));
      await removeFiles("templates", old.filter((o) => o.createdAt && Date.now() - Date.parse(o.createdAt) > 86_400_000).map((o) => o.path));
      return Response.json(await uploadLink("templates", `${INCOMING}${crypto.randomUUID()}.xlsx`, XLSX_TYPE));
    }

    const { bytes } = await getFile("templates", body.path, "The upload didn't arrive. Upload the workbook again.").catch((e: unknown) => { throw e instanceof HttpError && e.status === 404 ? new HttpError(400, e.message) : e; });
    // the contents must be a real .xlsx, not just the name (lib/file-types.ts)
    const problem = contentProblem("workbook.xlsx", bytes);
    if (problem) { await removeFiles("templates", [body.path]); throw new HttpError(400, "That file isn't a real .xlsx workbook."); }
    const { report, model } = await checkTemplate(db, bytes, body.name);
    if (body.action === "check") return Response.json({ report });

    if (report.errors.length) return Response.json({ error: "This workbook can't be added: " + report.errors[0], report }, { status: 400 });
    const xlsxPath = `${model.stamp}.xlsx`;
    const upErr = await putFile("templates", xlsxPath, bytes, XLSX_TYPE).then(() => null, (e: Error) => e);
    if (upErr) throw new HttpError(400, "Couldn't store the workbook: " + upErr.message);
    const { error } = await db.from("templates").insert({
      stamp: model.stamp, modified: String(model.templateModified), xlsx_path: xlsxPath, is_current: false,
      model: { ...model, addedBy: me.name || me.email, addedAt: new Date().toISOString() },
    });
    if (error) { await removeFiles("templates", [xlsxPath]); throw new HttpError(400, error.message); }
    if (body.current) await makeCurrent(db, model.stamp);
    await removeFiles("templates", [body.path]);
    return Response.json({ ok: true, stamp: model.stamp, label: model.templateModified });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: err.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    return errorResponse(err);
  }
}
