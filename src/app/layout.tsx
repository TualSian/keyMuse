import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Jost } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppProvider";
import { MetronomeProvider } from "@/components/MetronomeProvider";
import { ThemeProvider } from "@/components/ThemeProvider";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { Nav } from "@/components/Nav";

// Jost: a free, Futura-inspired geometric sans (Futura itself is commercial) for body + headings.
// JetBrains Mono for note names and numeric readouts.
const sans = Jost({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const display = Jost({ subsets: ["latin"], variable: "--font-display", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "KeyMuse — Hear it. Find it. Play it.",
  description: "Hum a melody, find its notes and key, get AI chord suggestions, and practise with a built-in tuner and metronome.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#06070f" },
    { media: "(prefers-color-scheme: light)", color: "#f6f5fb" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-theme is set before first paint by the inline script (no flash); React must not fight it
    <html lang="en" data-theme="dark" className={`${sans.variable} ${display.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider>
          <AppProvider>
            <MetronomeProvider>
              <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-ink-850 focus:px-3 focus:py-2 focus:text-fg">
                Skip to content
              </a>
              <Nav />
              <main id="main" className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 sm:px-6 md:pb-16 md:pt-10">
                {children}
              </main>
            </MetronomeProvider>
          </AppProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
