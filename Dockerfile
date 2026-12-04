# 基础镜像固定到具体版本，避免裸 node:24-alpine 这类滚动 tag 导致不同时间构建出的
# 镜像体积/行为漂移。升级时改下面两处 FROM，tag 从 docker-library/official-images
# 的 library/node 里选（如 24.23.0-alpine3.24）。
FROM node:24.23.0-alpine3.24 AS builder

# npm 源，可在构建时用 --build-arg NPM_REGISTRY=... 覆盖（国内网络建议用镜像源）
ARG NPM_REGISTRY=https://registry.npmjs.org
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY}

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages packages

# pnpm 版本由根 package.json 的 packageManager 锁定（corepack）
RUN corepack enable && \
    pnpm install && \
    pnpm build

# 按 lockfile 生成只含生产依赖的独立目录。最终镜像直接拷贝这份依赖，不再在镜像里
# 现场跑 pnpm install，同一 commit 多次构建的依赖版本一致。hoisted 布局无绝对软链，
# 可安全跨 stage COPY。
RUN NPM_CONFIG_NODE_LINKER=hoisted \
    pnpm --filter @easy-voice/backend deploy --prod --legacy /app/prod

FROM node:24.23.0-alpine3.24

ENV NODE_OPTIONS=--max-old-space-size=512

RUN apk add --no-cache ffmpeg

WORKDIR /app

COPY --from=builder /app/prod/package.json /app/package.json
COPY --from=builder /app/prod/node_modules /app/node_modules
COPY --from=builder /app/packages/backend/dist /app/dist
COPY --from=builder /app/packages/backend/public /app/public

EXPOSE 3000

# Run node directly: avoids pnpm's wrapper process and forwards SIGTERM properly.
CMD ["node", "dist/server.js"]
