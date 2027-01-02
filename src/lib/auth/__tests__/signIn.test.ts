import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/login/route";
import { canAccessRoute, getStaffSignInDestination } from "@/lib/auth/permissions";
import { updateSession } from "@/lib/supabase/middleware";

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));

const user = { id: "test-user", email: "cashier@example.test" };
const profile = { role: "cashier", is_active: true };
const sessionCookie = { name: "sb-test-auth-token", value: "test-session", options: { path: "/" } };
const cacheHeaders = { "Cache-Control": "private, no-store", Expires: "0" };

function mockSupabase({
  signInError,
  profileError,
  hasUser = true,
  staffProfile = profile,
}: {
  signInError?: { status: number; code?: string };
  profileError?: { code: string };
  hasUser?: boolean;
  staffProfile?: typeof profile;
} = {}) {
  const signOut = vi.fn();
  const client = vi.mocked(createServerClient);
  client.mockImplementation((_url, _key, options) => {
    const setAll = "setAll" in options.cookies ? options.cookies.setAll : undefined;
    const auth = {
      signInWithPassword: async () => {
        if (signInError) return { data: { session: null, user: null }, error: signInError };
        await setAll?.([sessionCookie], cacheHeaders);
        return { data: { session: {}, user }, error: null };
      },
      getUser: async () => {
        await setAll?.([hasUser ? sessionCookie : { ...sessionCookie, value: "", options: { path: "/", maxAge: 0 } }], cacheHeaders);
        return { data: { user: hasUser ? user : null }, error: null };
      },
      signOut,
    };
    const from = () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: profileError ? null : staffProfile, error: profileError }),
        }),
      }),
    });
    return { auth, from } as unknown as ReturnType<typeof createServerClient>;
  });
  return signOut;
}

function signIn(role = "cashier", next = "/orders/new?type=takeaway") {
  return POST(new NextRequest("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: "fixture-password", role, next }),
  }));
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "fixture-publishable-key");
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("staff sign-in", () => {
  it("keeps the session and directs staff back to their requested order screen", async () => {
    mockSupabase();
    const response = await signIn();
    expect(response.status).toBe(200);
    expect((await response.json()).redirectTo).toBe("/orders/new?type=takeaway");
    expect(response.cookies.get(sessionCookie.name)?.value).toBe(sessionCookie.value);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("rejects a role mismatch even with a valid password", async () => {
    const signOut = mockSupabase();
    const response = await signIn("admin");
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("selected role");
    expect(response.cookies.getAll()).toEqual([]);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("keeps invalid credentials generic and distinguishes temporary Auth failures", async () => {
    mockSupabase({ signInError: { status: 400, code: "invalid_credentials" } });
    const denied = await signIn();
    expect(denied.status).toBe(401);
    expect((await denied.json()).error).toContain("Invalid email or password");
    mockSupabase({ signInError: { status: 502 } });
    const unavailable = await signIn();
    expect(unavailable.status).toBe(503);
    expect((await unavailable.json()).error).toContain("temporarily unavailable");
  });

  it("distinguishes profile lookup failures from disabled accounts", async () => {
    mockSupabase({ profileError: { code: "42501" } });
    expect((await signIn()).status).toBe(503);
    mockSupabase({ staffProfile: { role: "cashier", is_active: false } });
    expect((await signIn()).status).toBe(403);
  });

  it("falls back to the role home for protected, external or auth destinations", () => {
    expect(getStaffSignInDestination("cashier", "/staff")).toBe("/orders");
    for (const next of ["//example.test", "/\\example.test", "/%2Fexample.test", "https://example.test", "/login?next=/dashboard", "/api/auth/logout"]) {
      expect(getStaffSignInDestination("admin", next)).toBe("/dashboard");
    }
  });
});

describe("staff session redirects", () => {
  it("allows unauthenticated visitors to view public marketing routes", async () => {
    mockSupabase({ hasUser: false });
    for (const path of ["/", "/features", "/pricing", "/about", "/contact", "/faq"]) {
      const response = await updateSession(new NextRequest(`http://localhost${path}`));
      expect(response.headers.get("Location")).toBeNull();
    }
  });
  it("forwards refreshed session cookies and prohibitions on caching", async () => {
    mockSupabase();
    const response = await updateSession(new NextRequest("http://localhost/login?next=%2Forders%2Fnew%3Ftype%3Ddelivery"));
    expect(response.headers.get("Location")).toBe("http://localhost/orders/new?type=delivery");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.cookies.get(sessionCookie.name)?.value).toBe(sessionCookie.value);
  });

  it("clears expired sessions and preserves the requested query string", async () => {
    mockSupabase({ hasUser: false });
    const response = await updateSession(new NextRequest("http://localhost/orders/new?type=delivery"));
    const destination = new URL(response.headers.get("Location")!);
    expect(destination.pathname).toBe("/login");
    expect(destination.searchParams.get("next")).toBe("/orders/new?type=delivery");
    expect(response.cookies.get(sessionCookie.name)?.maxAge).toBe(0);
  });

  it("allows kitchen staff to open thermal KOT slips without granting access to orders or receipts", () => {
    expect(canAccessRoute("kitchen", "/orders/12345/kot")).toBe(true);
    expect(canAccessRoute("kitchen", "/orders/12345/receipt")).toBe(false);
    expect(canAccessRoute("kitchen", "/orders/12345")).toBe(false);
    expect(canAccessRoute("kitchen", "/orders")).toBe(false);
    expect(canAccessRoute("kitchen", "/orders/new")).toBe(false);
  });
});
