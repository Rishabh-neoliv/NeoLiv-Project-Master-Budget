// Runs before every page and API call: refreshes the Supabase session, sends signed-out people to /login, and ends the
// session of someone an admin has removed (profiles.removed_at, migration 0011; user, 2026-12-04): their sign-in token
// would otherwise keep working until it expires, up to an hour.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { REMOVED_CODE } from "@/lib/access";

const PUBLIC = ["/login", "/auth"];

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(p + "/"));

  if (signedIn) {
    // removed? (one read of their own profile; a database without the column counts nobody as removed)
    const { data: me } = await supabase.from("profiles").select("removed_at").eq("id", data.claims.sub as string).maybeSingle();
    if (me?.removed_at) {
      await supabase.auth.signOut({ scope: "local" }); // clears the session cookies on `response`
      const out = path.startsWith("/api/")
        ? NextResponse.json({ error: "Your access to this app has been removed." }, { status: 401 })
        : NextResponse.redirect(new URL(`/login?error=${REMOVED_CODE}`, request.url));
      for (const c of response.cookies.getAll()) out.cookies.set(c);
      return out;
    }
  }

  if (!signedIn && !isPublic && !path.startsWith("/api/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  if (signedIn && path === "/login") return NextResponse.redirect(new URL("/", request.url));
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
