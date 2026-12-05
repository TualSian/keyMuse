import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppProvider";
import { MetronomeProvider } from "@/components/MetronomeProvider";
import { Nav } from "@/components/Nav";

// Body: Plus Jakarta Sans · Headings & logo: Bricolage Grotesque · Notes & numbers: JetBrains Mono
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "KeyMuse — Hear it. Find it. Play it.",
  description: "Hum a melody, find its notes and key, get AI chord suggestions, and practise with a built-in tuner and metronome.",
};

export const viewport: Viewport = {
  themeColor: "#06070f",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      <body className="font-sans antialiased">
        <AppProvider>
          <MetronomeProvider>
            <Nav />
            <main className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 sm:px-6 md:pb-16 md:pt-10">{children}</main>
          </MetronomeProvider>
        </AppProvider>
      </body>
    </html>
  );
}
