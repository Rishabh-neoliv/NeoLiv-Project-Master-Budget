// What a removed person sees, and who may ask for access (user, 2026-12-04). Shared by the browser and the server.
//   Removing someone (Members → Remove…) signs them out at once: proxy.ts and requireUser check profiles.removed_at
//   (migration 0011) on every page and API call, and the live channel makes an open page reload straight away.
//   Signing in again with email and password then says REMOVED_SIGNIN; a Microsoft sign-in that isn't allowed (removed,
//   or never added) offers "Ask an admin for access" (app/api/access-requests, approved on Members).

/** a removed person signing in with email and password (user's wording, 2026-12-04) */
export const REMOVED_SIGNIN = "Invalid email. This email doesn't have access to NeoLiv Master Budget. Ask an admin if this is a mistake.";
/** shown on the sign-in page after a removed person's open session is ended */
export const SIGNED_OUT_REMOVED = "You've been signed out because your access to NeoLiv Master Budget was removed. Ask an admin if this is a mistake.";
/** the sign-in page's ?error= value for that */
export const REMOVED_CODE = "removed";

/** only NeoLiv addresses can ask for access (the Microsoft sign-in only takes NeoLiv accounts too) */
export const REQUEST_DOMAIN = "neoliv.in";
export const isNeolivEmail = (email: string) => email.trim().toLowerCase().endsWith("@" + REQUEST_DOMAIN);

/** a removed profile (removed_at from migration 0011; a database without it counts nobody as removed) */
export const isRemoved = (p: { removed_at?: string | null } | null | undefined) => !!p?.removed_at;

/** an open "Ask an admin for access" request as Members shows it; `person` is the account with that email, if any */
export interface AccessRequest {
  id: string; email: string; name: string; note: string; createdAt: string;
  person: { id: string; name: string; status: "removed" | "active" | "invited" } | null;
}
