"use client";

import React, { Suspense, useState } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import type { StaffRole } from "@/types/database";
import { INVENTORY_ENABLED } from "@/lib/features";
import { RoleDropdown } from "./RoleDropdown";

const fieldClassName =
  "h-12 w-full rounded-lg border border-field-border bg-surface px-3.5 text-base outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand-border";
const labelClassName = "mb-2 block text-sm font-medium";

function LoginForm() {
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? undefined;
  const signInIssue = searchParams.get("error");

  const [role, setRole] = useState<StaffRole | "">("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    signInIssue === "disabled" ? "Your staff account is disabled. Please contact an Admin." :
      signInIssue === "unavailable" ? "Your staff account could not be verified. Please try again shortly." : null
  );

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    if (!role) {
      setError("Select your staff role.");
      return;
    }

    if (!email.trim() || !password) {
      setError("Please enter both your email and password.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password, role, next }),
        credentials: "same-origin",
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.ok) {
        setError(payload.error || `Sign-in failed (${res.status})`);
        return;
      }

      window.location.assign(payload.redirectTo || "/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error while signing in.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-dvh flex-col bg-background text-foreground lg:grid lg:grid-cols-2">
      <header className="bg-[#324a6e] px-5 pt-[calc(1.25rem+var(--bb-safe-top))] pb-5 text-white sm:px-10 lg:flex lg:flex-col lg:justify-between lg:bg-[linear-gradient(180deg,#324a6e_8rem,var(--bb-sidebar-mid)_42%)] lg:px-10 lg:pt-[calc(2.5rem+var(--bb-safe-top))] lg:pb-10 xl:px-14">
        <div className="mx-auto flex max-w-[480px] items-center gap-3.5 lg:mx-0">
          <Image
            src="/kodnod-logo.png"
            width={332}
            height={88}
            alt="KODNOD Digital Systems"
            loading="eager"
            unoptimized
            className="h-8 w-auto lg:h-12"
          />
          <p className="border-l border-white/20 pl-3.5 text-xl font-semibold tracking-tight lg:hidden">Kodine</p>
        </div>

        <div className="hidden py-12 lg:block">
          <h2 className="text-[clamp(3.75rem,5.4vw,6rem)] leading-none font-bold tracking-[-0.045em]">Kodine</h2>
          <p className="mt-5 max-w-[26ch] text-xl leading-relaxed text-slate-300 xl:text-2xl">
            Run your whole restaurant from one screen.
          </p>
        </div>

        <ul className="hidden grid-cols-3 gap-3 text-sm text-slate-200 lg:grid xl:gap-4 xl:text-base">
          <li className="border-t-2 border-sky-200/90 pt-3">Dine-in orders</li>
          <li className="border-t-2 border-sky-200/90 pt-3">Delivery and riders</li>
          <li className="border-t-2 border-sky-200/90 pt-3">
            {INVENTORY_ENABLED ? "Inventory" : "Kitchen board"}
          </li>
        </ul>
      </header>

      <section aria-labelledby="sign-in-title" className="flex flex-1 items-center justify-center px-3 pt-6 pb-[calc(1.5rem+var(--bb-safe-bottom))] sm:px-10 lg:px-12 lg:pt-10">
        <div className="w-full max-w-[480px] rounded-2xl border border-divider bg-surface p-5 sm:p-10">
          <Link
            href="/"
            className="mb-5 inline-flex items-center gap-1.5 text-sm text-ink-secondary transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.6} />
            Back to home
          </Link>
          <h1 id="sign-in-title" className="text-3xl leading-tight font-bold tracking-[-0.035em] sm:text-4xl">
            Sign in
          </h1>
          <p className="mt-2 text-sm text-ink-secondary sm:text-base">Use your Bella Bite staff account.</p>

          {error && (
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.6} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-7 space-y-5 sm:mt-8">
            <RoleDropdown value={role} onChange={setRole} />
            <div>
              <label
                htmlFor="email"
                className={labelClassName}
              >
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClassName}
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className={labelClassName}
              >
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClassName}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} />}
              {loading ? "Signing in" : "Sign in"}
            </button>
          </form>
          <p className="mt-5 text-center text-sm text-ink-secondary">Forgot your password? Contact your admin.</p>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <LoginForm />
    </Suspense>
  );
}
