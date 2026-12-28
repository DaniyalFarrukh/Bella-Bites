import React from "react";
import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { RestaurantPreview } from "@/components/marketing/RestaurantPreview";
import { ContactForm } from "@/components/marketing/ContactForm";

export const metadata: Metadata = {
  title: "Contact — Kodine Restaurant Management",
  description: "Get in touch with KODNOD about setting up Kodine for your restaurant.",
};

export default function ContactPage() {
  return (
    <MarketingShell>
      <section className="mx-auto grid max-w-6xl items-start gap-12 px-6 py-16 lg:grid-cols-2">
        <div className="space-y-6">
          <div className="space-y-3">
            <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[#1d2530]">
              Contact
            </h1>
            <p className="text-base leading-relaxed text-[#64748b]">
              Tell us about your restaurant, branches, and printer or tablet setup.
              This form prepares an email. It does not store the message in the
              restaurant database.
            </p>
          </div>
          <RestaurantPreview />
        </div>

        <div className="rounded-2xl border border-[#e2e8f0] bg-white p-6 shadow-sm sm:p-8">
          <ContactForm />
        </div>
      </section>
    </MarketingShell>
  );
}
