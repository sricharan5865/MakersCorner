# Stage 1: Build Vite React frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app

RUN npm install -g pnpm@10.34.3
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json ./
COPY .figma ./.figma
COPY public ./public
COPY src ./src
COPY server/src/lib ./server/src/lib

ENV VITE_BASE_PATH=/
RUN pnpm run build

# Stage 2: Build Express + Prisma backend
FROM node:22-alpine AS backend-builder
WORKDIR /app/server

COPY server/package.json server/package-lock.json ./
RUN npm ci

COPY server/prisma ./prisma
RUN npx prisma generate

COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

# Prune devDependencies while keeping prisma CLI for `prisma migrate deploy`
RUN npm prune --omit=dev && npm install --no-save prisma@6.19.3

# Stage 3: Production runtime image
FROM node:22-alpine AS runner
WORKDIR /app/server

ENV NODE_ENV=production
ENV PORT=4000
ENV SERVE_STATIC=true

COPY --from=frontend-builder /app/dist /app/dist
COPY --from=backend-builder /app/server/dist ./dist
COPY --from=backend-builder /app/server/node_modules ./node_modules
COPY --from=backend-builder /app/server/package.json ./package.json
COPY --from=backend-builder /app/server/prisma ./prisma
COPY server/templates ./templates
COPY server/scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh

RUN mkdir -p /app/server/uploads && \
    sed -i 's/\r$//' /app/server/scripts/docker-entrypoint.sh && \
    chmod +x /app/server/scripts/docker-entrypoint.sh && \
    chown -R node:node /app

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/server/scripts/docker-entrypoint.sh"]
