import { NextResponse, type NextRequest } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { z } from "zod";
import { getSupabaseEnv } from "@/lib/supabase/config";

const resetSchema = z.object({
  user_id: z.string().uuid("Invalid staff account ID."),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
});

export async function POST(request: NextRequest) {
  try {
    const { url, key, isConfigured } = getSupabaseEnv();
    if (!isConfigured) {
      return NextResponse.json(
        { error: "Supabase environment variables are missing." },
        { status: 500 }
      );
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!serviceRoleKey) {
      return NextResponse.json(
        {
          error:
            "Password reset requires SUPABASE_SERVICE_ROLE_KEY in .env.local and Vercel Environment Variables (server-side only).",
        },
        { status: 500 }
      );
    }

    // 1. Verify caller is an active Admin
    const supabaseUserClient = createServerClient(url, key, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll() {
          // Read-only verification
        },
      },
    });

    const {
      data: { user: caller },
    } = await supabaseUserClient.auth.getUser();

    if (!caller) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const { data: callerProfile } = await supabaseUserClient
      .from("profiles")
      .select("role, is_active")
      .eq("id", caller.id)
      .maybeSingle();

    if (!callerProfile?.is_active || callerProfile.role !== "admin") {
      return NextResponse.json(
        { error: "Only an active Admin can reset staff passwords." },
        { status: 403 }
      );
    }

    // 2. Validate payload
    const body = await request.json().catch(() => null);
    const parsed = resetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request." },
        { status: 400 }
      );
    }

    const { user_id, password } = parsed.data;

    // 3. Update password via Supabase Admin API
    const adminClient = createSupabaseAdmin(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { error: updateErr } = await adminClient.auth.admin.updateUserById(
      user_id,
      { password }
    );

    if (updateErr) {
      return NextResponse.json(
        { error: updateErr.message || "Could not update password." },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to reset password." },
      { status: 500 }
    );
  }
}
