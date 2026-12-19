# Build context: repository root (pnpm workspace). Railway: set the service root to "/" and
# point at this Dockerfile (see apps/api/railway.json).
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @orrery/api...
RUN pnpm --filter @orrery/shared build && pnpm --filter @orrery/api build
# Fetch the schema engine now so `prisma migrate deploy` needs no download at boot.
RUN cd apps/api && npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > /dev/null

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo /repo
WORKDIR /repo/apps/api
EXPOSE 4000
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/index.js"]
