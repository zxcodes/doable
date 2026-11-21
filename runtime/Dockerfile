FROM node:24-bookworm-slim AS build
WORKDIR /opt/doable
COPY package*.json ./
RUN npm ci --omit=dev && npm install -g @anthropic-ai/claude-code@2.1.330 && claude --version
COPY template ./template
RUN npm ci --prefix template && npm run build --prefix template && rm -rf template/dist

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/doable
COPY --from=build /opt/doable/ ./
COPY --from=build /usr/local/ /usr/local/
RUN claude --version
COPY server.mjs commit-tree.mjs invoke.mjs workbench.mjs ./
ENV NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
