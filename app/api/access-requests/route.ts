// POST /api/access-requests { name, email, note? }   "Ask an admin for access" from the sign-in page, offered when a
// Microsoft sign-in isn't allowed (removed, or never added; user, 2026-12-04). Anyone may send one, so: NeoLiv
// addresses only, one open request per email (a second one updates it), a few per address a minute, and at most 100
// waiting. The answer is the same whoever asks. Admins and regional admins answer it on Members. No email is sent.
import { z } from "zod";
import { isNeolivEmail, REQUEST_DOMAIN } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";

const Body = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80),
  email: z.email("Enter your NeoLiv email.").transform((s) => s.trim().toLowerCase()),
  note: z.string().trim().max(500).default(""),
});
const recent = new Map<string, number[]>(); // per server instance: requests per address in the last minute
const SENT = { ok: true, message: "Your request is sent. An admin will look at it. Once they let you in, sign in again here." };

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
  const { name, email, note } = parsed.data;
  if (!isNeolivEmail(email)) return Response.json({ error: `Use your NeoLiv email (…@${REQUEST_DOMAIN}).` }, { status: 400 });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now(), hits = (recent.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= 5) return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  recent.set(ip, [...hits, now]);

  const db = createAdminClient();
  const { data: open, error } = await db.from("access_requests").select("id").eq("status", "open").ilike("email", email).maybeSingle();
  if (error) return Response.json({ error: "Requests can't be sent yet. Ask an admin directly." }, { status: 503 });
  if (open) {
    await db.from("access_requests").update({ name, ...(note ? { note } : {}) }).eq("id", open.id);
    return Response.json(SENT);
  }
  const { count } = await db.from("access_requests").select("id", { count: "exact", head: true }).eq("status", "open");
  if ((count ?? 0) >= 100) return Response.json({ error: "Too many requests are waiting. Ask an admin directly." }, { status: 429 });
  const { error: insErr } = await db.from("access_requests").insert({ email, name, note });
  if (insErr && !/duplicate/i.test(insErr.message)) return Response.json({ error: "Your request couldn't be sent. Try again." }, { status: 500 });
  return Response.json(SENT);
}
