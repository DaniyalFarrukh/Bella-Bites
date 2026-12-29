/**
 * Extracts a human-readable error message from standard Errors,
 * Supabase PostgrestError / AuthError plain objects ({ message, code, details }),
 * or unknown thrown values.
 */
export function getErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const code =
    typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message || "")
      : typeof err === "string"
      ? err
      : "";

  if (code === "23505" || msg.toLowerCase().includes("duplicate key")) {
    return msg || "A record with this value already exists.";
  }
  if (code === "42501" || msg.toLowerCase().includes("row-level security")) {
    return "Permission denied — please sign in with an authorized account.";
  }
  return msg.trim() || fallback;
}
