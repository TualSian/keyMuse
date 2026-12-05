import type { Config } from "tailwindcss";

// Theme tokens: every colour that differs between the dark and light themes resolves to a CSS
// variable (RGB channels) defined in globals.css for [data-theme="dark"] and [data-theme="light"].
// Brand fills that read well on both themes (muse-500/600/700, glow-400/500) stay constant.
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // surfaces: page → inset → card (dark navy in dark mode, soft off-white in light mode)
        ink: { 950: v("ink-950"), 900: v("ink-900"), 850: v("ink-850"), 800: v("ink-800"), 700: v("ink-700"), 600: v("ink-600") },
        // "the opposite of the background": text, borders and subtle overlays
        contrast: v("contrast"),
        fg: v("contrast"),
        // always-dark text for bright accent buttons (e.g. cyan)
        night: "#06070f",
        muse: { 100: v("muse-100"), 200: v("muse-200"), 300: v("muse-300"), 400: v("muse-400"), 500: "#8b5cf6", 600: "#7c3aed", 700: "#6d28d9" },
        glow: { 100: v("glow-100"), 200: v("glow-200"), 300: v("glow-300"), 400: "#22d3ee", 500: "#06b6d4" },
        // neutral text ramp (200 = strongest … 600 = decorative)
        slate: { 100: v("slate-100"), 200: v("slate-200"), 300: v("slate-300"), 400: v("slate-400"), 500: v("slate-500"), 600: v("slate-600") },
        // status text tints (fills/borders use the default 400/500 shades)
        amber: { 200: v("amber-200"), 300: v("amber-300") },
        emerald: { 200: v("emerald-200"), 300: v("emerald-300") },
        rose: { 200: v("rose-200"), 300: v("rose-300") },
        // status colours for graphics (tuner needle etc.)
        status: { good: v("status-good"), warn: v("status-warn"), bad: v("status-bad"), idle: v("status-idle") },
      },
      fontFamily: {
        // Real Futura where installed (built into macOS/iOS), Century Gothic on Windows, Jost as web fallback
        sans: ["Futura", "Futura PT", "Futura Std", "Century Gothic", "CenturyGothic", "var(--font-sans)", "system-ui", "sans-serif"],
        display: ["Futura", "Futura PT", "Futura Std", "Century Gothic", "CenturyGothic", "var(--font-display)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        card: "var(--card-shadow)",
      },
      keyframes: {
        pulseRing: {
          "0%": { transform: "scale(1)", opacity: "0.6" },
          "100%": { transform: "scale(1.8)", opacity: "0" },
        },
        fadeUp: {
          "0%": { transform: "translateY(8px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
      },
      animation: {
        pulseRing: "pulseRing 1.6s cubic-bezier(0.2,0.6,0.4,1) infinite",
        fadeUp: "fadeUp 0.4s ease-out both",
      },
    },
  },
  plugins: [],
};
export default config;
