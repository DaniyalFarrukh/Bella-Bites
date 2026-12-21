import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "Bella Bite — Inventory & Order Management",
  description:
    "Operations dashboard for Bella Bite, Mall of Mansehra. Orders, tables, kitchen, inventory, riders, and payment reconciliation.",
  icons: {
    icon: "/bella-bite-logo.png",
    apple: "/bella-bite-logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body className="min-h-screen bg-[#F7F7F5] text-[#181817] antialiased">
        {children}
      </body>
    </html>
  );
}
