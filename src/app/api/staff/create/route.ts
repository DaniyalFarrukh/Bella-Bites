import { NextResponse, type NextRequest } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { z } from "zod";
import { getSupabaseEnv } from "@/lib/supabase/config";

const createStaffSchema = z.object({
  full_name: z.string().trim().min(2, "Enter a full name.").max(120),
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
  phone: z.string().trim().max(40).optional().default(""),
  role: z.enum(["admin", "manager", "cashier", "waiter", "kitchen", "rider"]),
  vehicle_info: z.string().trim().max(120).optional().default(""),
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
            "Self-service account creation requires SUPABASE_SERVICE_ROLE_KEY in .env.local and Vercel Environment Variables (server-side only, never NEXT_PUBLIC_).",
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
          // Read-only auth verification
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
        { error: "Only an active Admin can create staff or rider logins." },
        { status: 403 }
      );
    }

    // 2. Validate payload
    const body = await request.json().catch(() => null);
    const parsed = createStaffSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid account details." },
        { status: 400 }
      );
    }

    const { full_name, email, password, phone, role, vehicle_info } = parsed.data;

    // 3. Create Supabase Auth user using server-only service role key
    const adminClient = createSupabaseAdmin(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role },
      user_metadata: { full_name },
    });

    if (createErr || !created.user) {
      return NextResponse.json(
        { error: createErr?.message || "Could not create login account." },
        { status: 400 }
      );
    }

    const newUserId = created.user.id;

    // Ensure profile row exists and has exact phone/role/active state
    const { error: profileErr } = await adminClient.from("profiles").upsert(
      {
        id: newUserId,
        full_name,
        email,
        phone: phone || null,
        role,
        is_active: true,
      },
      { onConflict: "id" }
    );

    if (profileErr) {
      await adminClient.auth.admin.deleteUser(newUserId).catch(() => undefined);
      return NextResponse.json(
        { error: `Could not create staff profile: ${profileErr.message}` },
        { status: 500 }
      );
    }

    // 4. If role is rider, automatically create & link public.riders row
    let riderRow = null;
    if (role === "rider") {
      const { data: insertedRider, error: rErr } = await adminClient
        .from("riders")
        .insert({
          profile_id: newUserId,
          full_name,
          phone: phone || "Not provided",
          vehicle_info: vehicle_info || null,
          availability: "available",
          is_active: true,
        })
        .select("*")
        .single();
      if (rErr) {
        await adminClient.auth.admin.deleteUser(newUserId).catch(() => undefined);
        return NextResponse.json(
          { error: `Could not create rider profile: ${rErr.message}` },
          { status: 500 }
        );
      }
      riderRow = insertedRider;
    }

    return NextResponse.json({
      ok: true,
      user: { id: newUserId, email, full_name, role },
      rider: riderRow,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create account." },
      { status: 500 }
    );
  }
}
