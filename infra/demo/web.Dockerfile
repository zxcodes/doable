ARG CHAT_IMAGE
FROM oven/bun:1.4.4 AS build
WORKDIR /build
COPY package.json bun.lock tsconfig*.json ./
COPY apps/platform apps/platform
COPY packages packages
RUN bun install --frozen-lockfile --ignore-scripts
RUN NITRO_PRESET=node-server bun run build

FROM ${CHAT_IMAGE}
WORKDIR /opt/doable/web
COPY --from=build /build/apps/platform/.output/ ./
COPY infra/demo/gateway.mjs ./
EXPOSE 3000
CMD ["node", "gateway.mjs"]
