// Master templates are for master admins only (migration 0009, lib/roles.ts), and only after they re-enter their own
// sign-in password: then they stay open for 15 minutes in that browser (user, 2026-12-03). The unlock is a signed,
// http-only cookie holding who and until when; it is checked on the server by every Master templates page and API
// route, so a link, a script or an unattended screen gets nothing.
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { audit } from "./audit";
import { HttpError, requireUser } from "./data";

export const UNLOCK_MINUTES = 15;
const COOKIE = "nl_master_unlock";
// the unlock is signed with the server's secret key (never sent to the browser); a different secret per purpose
const key = () => createHmac("sha256", process.env.SUPABASE_SECRET_KEY || "").update("master-templates-unlock").digest();
const sign = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

/** Until when this person's Master templates are unlocked in this browser (ms), or 0. */
export async function unlockedUntil(userId: string): Promise<number> {
  const raw = (await cookies()).get(COOKIE)?.value ?? "";
  const [uid, exp, sig] = raw.split(".");
  if (!uid || !exp || !sig || uid !== userId) return 0;
  const want = Buffer.from(sign(`${uid}.${exp}`)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return 0;
  const until = Number(exp);
  return Number.isFinite(until) && until > Date.now() ? until : 0;
}

/** For Master templates API routes: a master admin who unlocked them in the last 15 minutes. */
export async function requireMaster() {
  const ctx = await requireUser();
  if (!ctx.me.is_master) throw new HttpError(403, "Only a master admin can open the master templates.");
  if (!(await unlockedUntil(ctx.me.id))) throw new HttpError(423, "Master templates are locked. Enter your password to open them.");
  return ctx;
}

/** Checks the person's own password (without touching their session) and, if right, unlocks for 15 minutes. */
export async function unlock(password: string) {
  const { db, me } = await requireUser();
  if (!me.is_master) {
    await audit(db, { actor: me, target: me, kind: "member", action: "Master templates unlock", status: "failed", detail: "Not a master admin." });
    throw new HttpError(403, "Only a master admin can open the master templates.");
  }
  // a throwaway client: signing in here doesn't change the browser's own session
  const check = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await check.auth.signInWithPassword({ email: me.email, password });
  if (error || data.user?.id !== me.id) {
    await audit(db, { actor: me, target: me, kind: "member", action: "Master templates unlock", status: "failed", detail: "Wrong password." });
    throw new HttpError(400, /rate|too many/i.test(error?.message ?? "") ? "Too many tries. Wait a few minutes and try again." : "That password isn't right. Use the password you sign in with (set one in My profile if you only use Microsoft).");
  }
  await check.auth.signOut().catch(() => {}); // end the check's own session
  const exp = Date.now() + UNLOCK_MINUTES * 60_000;
  const body = `${me.id}.${exp}`;
  (await cookies()).set(COOKIE, `${body}.${sign(body)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: UNLOCK_MINUTES * 60 });
  return exp;
}

/** Locks them again now (the "Lock now" button). */
export async function lock() {
  (await cookies()).delete(COOKIE);
}
