"use client";

import React, { useState } from "react";

const fieldClass =
  "mt-1.5 w-full rounded-lg border border-[#cbd5e1] bg-white px-3.5 py-2.5 text-sm text-[#1d2530] outline-none transition-colors focus:border-[#245fa5] focus:ring-2 focus:ring-[#245fa5]/20";

export function ContactForm() {
  const [submitted, setSubmitted] = useState(false);

  if (submitted) {
    return (
      <div className="space-y-3 py-6 text-sm leading-relaxed text-[#334155]">
        <p className="text-base font-semibold text-[#1d2530]">
          Ready in your email app
        </p>
        <p>
          Your default email client should open with the enquiry filled in. If it
          did not open, write directly to{" "}
          <a
            href="mailto:hello@kodnod.com"
            className="font-medium text-[#245fa5] underline underline-offset-4"
          >
            hello@kodnod.com
          </a>
          .
        </p>
        <button
          type="button"
          onClick={() => setSubmitted(false)}
          className="inline-flex h-9 items-center rounded-lg border border-[#cbd5e1] px-3.5 text-xs font-medium text-[#334155] hover:bg-[#f8fafc]"
        >
          Write another message
        </button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const name = String(form.get("name") || "").trim();
        const restaurant = String(form.get("restaurant") || "").trim();
        const email = String(form.get("email") || "").trim();
        const message = String(form.get("message") || "").trim();

        const subject = `Kodine enquiry from ${name}${
          restaurant ? ` (${restaurant})` : ""
        }`;
        const body = `${message}\n\nRestaurant: ${
          restaurant || "Not specified"
        }\nReply-to: ${email}`;

        window.location.href = `mailto:hello@kodnod.com?subject=${encodeURIComponent(
          subject
        )}&body=${encodeURIComponent(body)}`;
        setSubmitted(true);
      }}
    >
      <div>
        <label htmlFor="contact-name" className="text-sm font-medium text-[#1d2530]">
          Name
        </label>
        <input id="contact-name" name="name" required className={fieldClass} />
      </div>
      <div>
        <label
          htmlFor="contact-restaurant"
          className="text-sm font-medium text-[#1d2530]"
        >
          Restaurant name
        </label>
        <input
          id="contact-restaurant"
          name="restaurant"
          className={fieldClass}
        />
      </div>
      <div>
        <label htmlFor="contact-email" className="text-sm font-medium text-[#1d2530]">
          Email
        </label>
        <input
          id="contact-email"
          name="email"
          type="email"
          required
          className={fieldClass}
        />
      </div>
      <div>
        <label
          htmlFor="contact-message"
          className="text-sm font-medium text-[#1d2530]"
        >
          What do you want to set up?
        </label>
        <textarea
          id="contact-message"
          name="message"
          rows={4}
          required
          className={fieldClass}
        />
      </div>
      <button
        type="submit"
        className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-[#245fa5] px-5 text-sm font-medium text-white transition-colors hover:bg-[#194d88]"
      >
        Open email enquiry
      </button>
    </form>
  );
}
