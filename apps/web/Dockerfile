# Build context: repository root. Railway: service root "/" with apps/web/railway.json.
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
ARG NEXT_PUBLIC_CHAIN_ID=4663
ARG NEXT_PUBLIC_RBH_RPC_URL=https://rpc.mainnet.chain.robinhood.com
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
ARG NEXT_PUBLIC_HL_BUILDER_ADDRESS
ARG NEXT_PUBLIC_HL_BUILDER_FEE_BPS=1.5
ARG NEXT_PUBLIC_ORRY_TOKEN_ADDRESS
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter @orrery/web...
RUN pnpm --filter @orrery/shared build && pnpm --filter @orrery/web build

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
