# syntax=docker/dockerfile:1
#
# The DevPilot web image: Next.js in standalone mode, run by the unprivileged `node` user.
#
# NEXT_PUBLIC_* values are compiled into the JavaScript the browser downloads, so they are build
# arguments, not runtime settings: rebuild the image after changing them. They are public by design
# (the API address, the Supabase URL and its publishable key). Never pass a secret as a build arg:
# build args are visible in the image history.
#
# The base image is pinned by version and digest (docs/VERSIONS.md); Dependabot proposes updates.
ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# ---- dependencies: exactly what package-lock.json says ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ARG NEXT_PUBLIC_API_URL=http://localhost:8001
ARG NEXT_PUBLIC_SUPABASE_URL=
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
ARG NEXT_PUBLIC_PRODUCT_NAME="DevPilot AI"
# "paddle" shows Plan and billing and lets Paddle's origins into the CSP (docs/BILLING.md).
ARG NEXT_PUBLIC_BILLING_PROVIDER=
# Turns on crash reports from the browser (docs/ERROR_TRACKING.md). A web DSN is public by design.
ARG NEXT_PUBLIC_SENTRY_DSN=
# The public address to list in search engines, and Google Search Console's proof (docs/MARKETING.md). Empty: not listed.
ARG NEXT_PUBLIC_SITE_URL=
ARG NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=
# Who runs the site and how to reach them, for its privacy page (docs/PRIVACY.md). Empty: no such page.
ARG NEXT_PUBLIC_SITE_OPERATOR=
ARG NEXT_PUBLIC_PRIVACY_CONTACT=
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} \
    NEXT_PUBLIC_PRODUCT_NAME=${NEXT_PUBLIC_PRODUCT_NAME} \
    NEXT_PUBLIC_BILLING_PROVIDER=${NEXT_PUBLIC_BILLING_PROVIDER} \
    NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=${NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION} \
    NEXT_PUBLIC_SITE_OPERATOR=${NEXT_PUBLIC_SITE_OPERATOR} \
    NEXT_PUBLIC_PRIVACY_CONTACT=${NEXT_PUBLIC_PRIVACY_CONTACT} \
    NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- runtime: only the standalone server and its static files ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# The pinned base image is as old as its pin: add the security fixes Debian has made since.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
# The server only needs `node`. npm, npx, yarn and corepack bring packages of their own, with their own flaws.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# Next.js writes its cache here; everything else stays owned by root and read-only to the server.
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]
