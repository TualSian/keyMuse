# KeyMuse — rules for coding assistants

## Cloud Run deployment rules (JustBuildLah workshop guardrails)
- The HTTP server binds to 0.0.0.0 and reads PORT from the environment (default 8080). The Dockerfile sets HOSTNAME=0.0.0.0 and PORT=8080 for the Next.js standalone server.
- Keep the app stateless; never rely on the container disk across restarts (melodies/recordings live in the user's browser).
- Keep `/healthz` returning HTTP 200 `{"status":"ok"}`.
- Read GEMINI_API_KEY and GEMINI_MODEL from environment variables only (Secret Manager on Cloud Run). Never hardcode keys, never expose them to the browser, never bake them into the image.
- Keep the Dockerfile clean and multi-stage; `npm run build` must pass before deploying.

## Engineering rules for this project
- Audio analysis, pitch shifting, the tuner and the metronome run locally; Gemini only receives structured note data, never raw audio.
- Never present local/offline results as Gemini output; label sources.
- Never silently substitute a Gemini model; GEMINI_MODEL is explicit.
- Run `npm run check` (lint, typecheck, unit tests, build) and `npm run test:e2e` before claiming something works; report untested items honestly.
