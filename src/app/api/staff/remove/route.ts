import { NextResponse, type NextRequest } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { z } from "zod";
import { getSupabaseEnv } from "@/lib/supabase/config";

const removeSchema = z.object({
  user_id: z.string().uuid("Invalid staff account ID."),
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
            "Removing accounts requires SUPABASE_SERVICE_ROLE_KEY in .env.local and Vercel Environment Variables (server-side only).",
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
        { error: "Only an active Admin can remove staff accounts." },
        { status: 403 }
      );
    }

    // 2. Validate payload & prevent self-removal
    const body = await request.json().catch(() => null);
    const parsed = removeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request." },
        { status: 400 }
      );
    }

    const { user_id } = parsed.data;
    if (user_id === caller.id) {
      return NextResponse.json(
        { error: "You cannot remove your own currently signed-in Admin account." },
        { status: 400 }
      );
    }

    const adminClient = createSupabaseAdmin(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 3. Deactivate any linked rider row (keeps past deliveries intact)
    const { error: riderErr } = await adminClient
      .from("riders")
      .update({ is_active: false, availability: "offline", profile_id: null })
      .eq("profile_id", user_id);
    if (riderErr) {
      return NextResponse.json(
        { error: `Could not deactivate linked rider record: ${riderErr.message}` },
        { status: 500 }
      );
    }

    // 4. Mark profile inactive first so access stops immediately and verify row existed
    const { data: updatedProfiles, error: profErr } = await adminClient
      .from("profiles")
      .update({ is_active: false })
      .eq("id", user_id)
      .select("id");
    if (profErr) {
      return NextResponse.json(
        { error: `Could not deactivate staff profile: ${profErr.message}` },
        { status: 500 }
      );
    }
    if (!updatedProfiles || updatedProfiles.length === 0) {
      return NextResponse.json(
        { error: "Staff account was not found." },
        { status: 404 }
      );
    }

    // 5. Try deleting Auth login; if FK constraints keep profile history, ban the Auth user permanently
    let authStatus: "deleted" | "banned" = "deleted";
    const { error: delErr } = await adminClient.auth.admin.deleteUser(user_id);
    if (delErr) {
      const { error: banErr } = await adminClient.auth.admin.updateUserById(user_id, {
        ban_duration: "876000h",
      });
      if (banErr) {
        return NextResponse.json(
          {
            error: `Profile deactivated, but could not revoke Auth login (${banErr.message}). Please retry removal.`,
          },
          { status: 500 }
        );
      }
      authStatus = "banned";
    }

    return NextResponse.json({ ok: true, auth_status: authStatus });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove account." },
      { status: 500 }
    );
  }
}
