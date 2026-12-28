"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";

const NAV_LINKS = [
  { href: "/features", label: "Features" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
  { href: "/faq", label: "FAQ" },
] as const;

function KodineMark({ large = false }: { large?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Image
        src="/kodine-mark.png"
        width={76}
        height={76}
        alt=""
        unoptimized
        loading="eager"
        className={
          large ? "h-9 w-9 shrink-0 object-contain" : "h-7 w-7 shrink-0 object-contain"
        }
      />
      <span
        className={`font-semibold tracking-tight text-[#1d2530] ${
          large ? "text-xl" : "text-base"
        }`}
      >
        Kodine
      </span>
    </span>
  );
}

export function MarketingShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-dvh bg-white text-[#1d2530]">
      <header className="sticky top-0 z-40 border-b border-[#e2e8f0] bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between gap-6 px-6 md:grid md:grid-cols-[1fr_auto_1fr]">
          <Link
            href="/"
            onClick={() => setMenuOpen(false)}
            className="justify-self-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#245fa5]"
          >
            <KodineMark large />
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center justify-center gap-7 text-sm text-[#64748b] md:flex"
          >
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`transition-colors ${
                    active
                      ? "font-medium text-[#1d2530]"
                      : "hover:text-[#1d2530]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center justify-self-end gap-2">
            <Link
              href="/login"
              className="hidden h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-[#334155] transition-colors hover:bg-[#f1f5f9] hover:text-[#1d2530] sm:inline-flex"
            >
              Sign in
            </Link>
            <Link
              href="/login"
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[#245fa5] px-4 text-sm font-medium text-white transition-colors hover:bg-[#194d88] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#245fa5]"
            >
              Get started
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              aria-expanded={menuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#e2e8f0] text-[#334155] hover:bg-[#f8fafc] md:hidden"
            >
              {menuOpen ? (
                <X className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Menu className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            aria-label="Mobile"
            className="flex flex-col gap-1 border-t border-[#e2e8f0] bg-white px-6 py-4 text-sm md:hidden"
          >
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className={`rounded-lg px-3 py-2.5 transition-colors ${
                    active
                      ? "bg-[#f1f5f9] font-medium text-[#1d2530]"
                      : "text-[#64748b] hover:bg-[#f8fafc] hover:text-[#1d2530]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
            <Link
              href="/login"
              onClick={() => setMenuOpen(false)}
              className="mt-1 rounded-lg px-3 py-2.5 font-medium text-[#245fa5] hover:bg-[#edf5ff]"
            >
              Sign in to workspace
            </Link>
          </nav>
        )}
      </header>

      <main>{children}</main>

      <footer className="mt-20 border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-8 px-6 py-12 md:flex-row md:items-start">
          <div className="space-y-3">
            <KodineMark />
            <p className="max-w-sm text-sm leading-relaxed text-[#64748b]">
              Restaurant management software by KODNOD. Orders, kitchen tickets,
              stock, deliveries, and cash shifts stay in one workspace.
            </p>
            <p className="text-xs text-[#94a3b8]">
              &copy; 2026 KODNOD Digital Systems.
            </p>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-[#64748b]">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="transition-colors hover:text-[#1d2530]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href="/login"
              className="font-medium text-[#245fa5] transition-colors hover:text-[#194d88]"
            >
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
