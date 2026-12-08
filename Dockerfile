# syntax=docker/dockerfile:1
FROM node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS base

FROM base AS deps
WORKDIR /app

COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts

FROM base AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules

# Generate Prisma Client before copying app source so schema-unchanged builds reuse this layer
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN npx prisma generate

COPY . .

RUN --mount=type=cache,target=/app/.next/cache \
    npm run build

FROM base AS runner
WORKDIR /app

ENV NODE_ENV="production"
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public

RUN mkdir .next
RUN chown nextjs:nodejs .next

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/certs ./certs
COPY scripts/start.sh ./start.sh

ENV NODE_EXTRA_CA_CERTS="/app/certs/supabase-prod-ca-2021.crt"

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

ENTRYPOINT ["./start.sh"]
CMD ["node", "server.js"]
