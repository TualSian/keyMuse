# KeyMuse — production image for Google Cloud Run
# Build:  docker build -t keymuse .
# Run:    docker run -p 8080:8080 -e GEMINI_API_KEY=... -e GEMINI_MODEL=gemini-4-hydrogen keymuse
# Secrets are injected at runtime (Cloud Run --set-secrets); nothing secret is baked into the image.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
# Cloud Run sends traffic to $PORT (8080); bind every interface, not 127.0.0.1.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
USER app
EXPOSE 8080
CMD ["node", "server.js"]
