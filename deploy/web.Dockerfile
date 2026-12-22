# The management portal and the public web pages (Next.js).
FROM node:22-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace=@kpf/web --workspace=@kpf/shared
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build --workspace=@kpf/web && npm prune --omit=dev --workspace=@kpf/web --workspace=@kpf/shared && rm -rf apps/web/.next/cache

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app ./
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["npm", "run", "start", "--", "--port", "3000"]
