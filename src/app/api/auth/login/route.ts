import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { z } from "zod";
import { getStaffSignInDestination, isStaffRole } from "@/lib/auth/permissions";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { STAFF_ROLES } from "@/types/database";

const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  password: z.string().min(1, "Please enter your password.").max(256),
  role: z.enum(STAFF_ROLES, "Select a valid staff role.").optional(),
  next: z.string().optional(),
});

// Lightweight per-IP/email sliding-window rate limiter (10 attempts per 5 minutes)
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;
const RATE_LIMIT_MAX_KEYS = 2000;
const attemptLog = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  if (attemptLog.size > RATE_LIMIT_MAX_KEYS) {
    for (const [k, timestamps] of attemptLog.entries()) {
      const active = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (active.length === 0) {
        attemptLog.delete(k);
      } else {
        attemptLog.set(k, active);
      }
    }
  }
  const recent = (attemptLog.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    attemptLog.set(key, recent);
    return true;
  }
  recent.push(now);
  attemptLog.set(key, recent);
  return false;
}

export async function POST(request: NextRequest) {
  try {
    const { url, key, isConfigured } = getSupabaseEnv();
    if (!isConfigured) {
      return NextResponse.json(
        { error: "Supabase environment variables are missing." },
        { status: 500 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Please enter both your email and password." },
        { status: 400 }
      );
    }

    const { email, password, role: selectedRole, next } = parsed.data;
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "unknown";
    const rateKey = `${ip}:${email.toLowerCase()}`;
    if (isRateLimited(rateKey)) {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please wait 5 minutes and try again." },
        { status: 429 }
      );
    }

    const cookiesToApply: Array<{ name: string; value: string; options: CookieOptions }> = [];
    const sessionHeaders = new Headers();

    const supabase = createServerClient(url, key, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach((c) => cookiesToApply.push(c));
          Object.entries(headers).forEach(([name, value]) => sessionHeaders.set(name, value));
        },
      },
    });

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.session) {
      if (error?.status === 429) {
        return NextResponse.json(
          { error: "Too many sign-in attempts. Please wait a few minutes and try again." },
          { status: 429 }
        );
      }
      if (error?.code === "email_not_confirmed") {
        return NextResponse.json(
          { error: "Confirm your staff email before signing in." },
          { status: 403 }
        );
      }
      if (!error || !error.status || error.status >= 500) {
        return NextResponse.json(
          { error: "Sign-in is temporarily unavailable. Please try again shortly." },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { error: "Invalid email or password. Use the staff email issued by your admin." },
        { status: 401 }
      );
    }

    const { data: profileRow, error: profileError } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError) {
      await supabase.auth.signOut({ scope: "local" });
      return NextResponse.json(
        { error: "Your staff account could not be verified. Please try again shortly." },
        { status: 503 }
      );
    }

    const role = profileRow?.role;
    if (!profileRow?.is_active || !isStaffRole(role)) {
      await supabase.auth.signOut({ scope: "local" });
      return NextResponse.json(
        { error: "Your staff account is disabled. Please contact an Admin." },
        { status: 403 }
      );
    }

    if (selectedRole && selectedRole !== role) {
      await supabase.auth.signOut({ scope: "local" });
      return NextResponse.json(
        { error: "The selected role does not match your staff account." },
        { status: 403 }
      );
    }

    // Clear rate-limit log on successful active sign-in
    attemptLog.delete(rateKey);

    const response = NextResponse.json({
      ok: true,
      user: { id: data.user.id, email: data.user.email, role },
      redirectTo: getStaffSignInDestination(role, next),
    }, { headers: sessionHeaders });
    response.headers.set("Cache-Control", "private, no-store");

    cookiesToApply.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, {
        ...options,
        path: "/",
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      });
    });

    return response;
  } catch {
    return NextResponse.json(
      { error: "Sign-in failed. Please try again." },
      { status: 500 }
    );
  }
}
