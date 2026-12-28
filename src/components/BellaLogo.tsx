import React from "react";

interface BellaLogoProps {
  compact?: boolean;
  size?: "sm" | "md" | "lg";
}

export function BellaLogo({ compact = false, size = "md" }: BellaLogoProps) {
  const dim =
    size === "lg" ? "h-16 w-16" : size === "sm" ? "h-8 w-8" : "h-10 w-10";

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`${dim} shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-black/10`}
      >
        <img
          src="/bella-bite-logo.png"
          alt="Bella Bite"
          className="h-full w-full object-contain p-0.5"
        />
      </div>
      {!compact && (
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            Bella Bite
          </div>
          <div className="truncate text-[12px] text-ink-muted">
            Mansehra
          </div>
        </div>
      )}
    </div>
  );
}
