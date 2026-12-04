// "Sign in with Microsoft" comes back here: Supabase hands over a one-time code, which becomes a signed-in
// session (the PKCE code verifier is in a cookie set when the sign-in started). Only people the admin has
// already added can get in: new sign-ups are switched off in Supabase, and the Microsoft app only accepts
// NeoLiv accounts (docs/Microsoft sign-in.md).
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

// ask=1: someone who isn't allowed in (never added, or removed) gets "Ask an admin for access" there (user, 2026-12-04)
const toLogin = (origin: string, message: string, ask = false) => NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(message)}${ask ? "&ask=1" : ""}`, origin));
const NOT_ADDED = "Your Microsoft account doesn't have access to this app yet.";
const REMOVED = "Your access to this app has been removed.";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  // only an internal path, so a crafted ?next=//evil.com can't redirect off-site after sign-in
  const next = safeNext(url.searchParams.get("next"), "/");
  const problem = url.searchParams.get("error_description") || url.searchParams.get("error");
  if (problem) {
    // Supabase's wording for someone who isn't in the app yet, or was removed
    if (/signup|sign up|not allowed/i.test(problem)) return toLogin(url.origin, NOT_ADDED, true);
    if (/banned/i.test(problem)) return toLogin(url.origin, REMOVED, true);
    return toLogin(url.origin, "Microsoft sign-in didn't work: " + problem);
  }
  const code = url.searchParams.get("code");
  if (!code) return toLogin(url.origin, "Microsoft sign-in didn't finish. Please try again.");
  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error && /banned/i.test(error.message)) return toLogin(url.origin, REMOVED, true);
  if (error) return toLogin(url.origin, /verifier/i.test(error.message) ? "Microsoft sign-in didn't finish. Start again from this page, in the same browser."
    : "Microsoft sign-in didn't finish (" + error.message + "). Please try again.");
  return NextResponse.redirect(new URL(next, url.origin));
}
