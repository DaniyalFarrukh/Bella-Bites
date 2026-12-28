import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { canAccessRoute, getDefaultRouteForRole, getStaffSignInDestination, isStaffRole } from "@/lib/auth/permissions";
import { getSupabaseEnv } from "./config";

const PUBLIC_ROUTES = new Set(["/", "/features", "/pricing", "/about", "/contact", "/faq"]);

export async function updateSession(request: NextRequest) {
  const { url, key, isConfigured } = getSupabaseEnv();
  const pathname = request.nextUrl.pathname;
  const isLogin = pathname === "/login";
  const isPublic = PUBLIC_ROUTES.has(pathname);
  const isApiOrStatic = pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.includes(".");
  if (!isConfigured || isApiOrStatic || isPublic) {
    return NextResponse.next({ request });
  }

  const sessionHeaders = new Headers();
  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        const previousCookies = supabaseResponse.cookies.getAll();
        supabaseResponse = NextResponse.next({ request });
        previousCookies.forEach((cookie) => supabaseResponse.cookies.set(cookie));
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
        Object.entries(headers).forEach(([name, value]) => sessionHeaders.set(name, value));
        sessionHeaders.forEach((value, name) => supabaseResponse.headers.set(name, value));
      },
    },
  });

  const redirectWithSession = (destination: string) => {
    const redirect = NextResponse.redirect(new URL(destination, request.url));
    supabaseResponse.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    sessionHeaders.forEach((value, name) => redirect.headers.set(name, value));
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  };

  const redirectToSignIn = (error?: "disabled" | "unavailable") => {
    const query = new URLSearchParams({ next: pathname + request.nextUrl.search });
    if (error) query.set("error", error);
    return redirectWithSession(`/login?${query}`);
  };

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (!user) {
    return isLogin
      ? supabaseResponse
      : redirectToSignIn(authError?.status && authError.status >= 500 ? "unavailable" : undefined);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return isLogin ? supabaseResponse : redirectToSignIn("unavailable");
  }

  const role = profile?.role;
  if (!profile?.is_active || !isStaffRole(role)) {
    await supabase.auth.signOut({ scope: "local" });
    return isLogin ? supabaseResponse : redirectToSignIn("disabled");
  }

  if (isLogin) {
    return redirectWithSession(getStaffSignInDestination(role, request.nextUrl.searchParams.get("next")));
  }

  if (!canAccessRoute(role, pathname)) {
    return redirectWithSession(getDefaultRouteForRole(role));
  }

  return supabaseResponse;
}
