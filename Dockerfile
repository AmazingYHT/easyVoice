FROM node:20-alpine AS builder

# npm 源，可在构建时用 --build-arg NPM_REGISTRY=... 覆盖（国内网络建议用镜像源）
ARG NPM_REGISTRY=https://registry.npmjs.org
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY}

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages packages

RUN corepack enable && \
    pnpm install && \
    pnpm build

FROM node:20-alpine

ARG NPM_REGISTRY=https://registry.npmjs.org
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY} \
    NODE_OPTIONS=--max-old-space-size=512

RUN apk add --no-cache ffmpeg

WORKDIR /app

RUN corepack enable

COPY --from=builder /app/packages/backend/package.json /app/package.json
COPY --from=builder /app/packages/backend/dist /app/dist
COPY --from=builder /app/packages/backend/public /app/public
COPY --from=builder /app/pnpm-lock.yaml /app/pnpm-lock.yaml

RUN pnpm install --prod

EXPOSE 3000

# Run node directly: avoids pnpm's wrapper process and forwards SIGTERM properly.
CMD ["node", "dist/server.js"]