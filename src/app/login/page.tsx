"use client";

import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Loader2, MapPin, Phone } from "lucide-react";

function LoginForm() {
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next") || "/";
  const nextPath =
    rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.startsWith("/\\")
      ? rawNext
      : "/";
  const disabledParam = searchParams.get("error") === "disabled";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    disabledParam ? "Your staff account is disabled. Please contact an Admin." : null
  );

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError("Please enter both your email and password.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
        credentials: "same-origin",
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.ok) {
        setError(payload.error || `Sign-in failed (${res.status})`);
        return;
      }

      const destination =
        payload.redirectTo ||
        (nextPath.startsWith("/") ? nextPath : "/");
      window.location.href = destination;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error while signing in.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F7F5] px-4 py-12">
      <div className="w-full max-w-[400px]">
        {/* Brand Header */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 inline-flex items-center justify-center overflow-hidden rounded-2xl bg-[#2E486B] px-4 py-2.5 shadow-sm ring-1 ring-black/[0.08]">
            <img
              src="/kodnod-logo.png"
              alt="KODNOD Digital Systems"
              className="h-10 w-auto object-contain"
            />
          </div>
          <h1 className="text-[24px] font-bold tracking-tight text-[#181817]">
            KodDine
          </h1>
          <div className="mt-1.5 inline-flex items-center gap-2 text-[13px] font-medium text-[#595753]">
            <img
              src="/bella-bite-logo.png"
              alt="Bella Bite"
              className="h-5 w-5 rounded-full bg-white object-contain ring-1 ring-black/[0.1]"
            />
            <span>Bella Bite · by <span className="font-semibold text-[#C9331A]">KODNOD</span></span>
          </div>
        </div>

        {/* Sign-in Card */}
        <div className="rounded-2xl border border-black/[0.08] bg-white p-7 shadow-sm">
          <h2 className="text-[16px] font-semibold text-[#181817]">
            Staff sign in
          </h2>
          <p className="mt-1 text-[13px] text-[#84817B]">
            Enter your restaurant account credentials
          </p>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.6} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="email"
                className="mb-1.5 block text-[12px] font-medium text-[#181817]"
              >
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@bellabite.pk"
                className="h-10 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[13px] text-[#181817] outline-none transition-colors placeholder:text-[#A4A19B] focus:border-[#C9331A] focus:ring-2 focus:ring-[#C9331A]/15"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-[12px] font-medium text-[#181817]"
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
                placeholder="Password"
                className="h-10 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[13px] text-[#181817] outline-none transition-colors placeholder:text-[#A4A19B] focus:border-[#C9331A] focus:ring-2 focus:ring-[#C9331A]/15"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#C9331A] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#AE2912] disabled:opacity-60"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} />}
              {loading ? "Signing in" : "Sign in"}
            </button>
          </form>
        </div>

        {/* Restaurant Footer */}
        <div className="mt-6 flex flex-col items-center gap-1.5 text-center text-[12px] text-[#84817B]">
          <div className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5" strokeWidth={1.5} />
            Mall of Mansehra, Near Shell Pump, Pakhwal Chowk
          </div>
          <div className="flex items-center gap-1.5 tabular-nums">
            <Phone className="h-3.5 w-3.5" strokeWidth={1.5} />
            +92-329-8698197 / 0997-441152
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F7F5]" />}>
      <LoginForm />
    </Suspense>
  );
}
