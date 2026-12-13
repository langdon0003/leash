// nexxo-fp: e4a27347
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin", "latin-ext", "vietnamese"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Leash: give your AI agent a budget, not your card", template: "%s · Leash" },
  description: "A VND wallet that gives an AI agent a spending mandate: locked budget, per-payment limit, merchant allow-list, passkey approval.",
};

export const viewport: Viewport = { themeColor: "#0f6b5c" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-canvas text-ink">{children}</body>
    </html>
  );
}
