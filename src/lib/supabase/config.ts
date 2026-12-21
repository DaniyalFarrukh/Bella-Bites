export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    "";

  const isConfigured =
    Boolean(url) &&
    Boolean(key) &&
    !url.includes("YOUR-PROJECT-REF") &&
    !key.includes("YOUR-SUPABASE");

  return { url, key, isConfigured };
}
