import React from "react";
import Link from "next/link";
import { Database } from "lucide-react";

export function SetupBanner() {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-black/[0.08] bg-white px-4 py-3.5">
      <div className="flex items-start gap-3">
        <Database className="mt-0.5 h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.6} />
        <div className="text-[13px] leading-snug text-ink-secondary">
          <span className="font-medium text-foreground">Supabase not connected yet</span>
          <span className="mx-1.5 text-field-border">/</span>
          Add <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-foreground">.env.local</code> and run the SQL files in{" "}
          <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-foreground">supabase/migrations</code> to enable live data and staff login
        </div>
      </div>
      <Link
        href="/settings"
        className="shrink-0 rounded-lg border border-black/[0.12] bg-white px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-background"
      >
        Setup guide
      </Link>
    </div>
  );
}
