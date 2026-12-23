# The API and the worker share this image. Build from the repository root (compose does).
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --workspace=@kpf/api --workspace=@kpf/shared && npm cache clean --force
COPY packages/shared packages/shared
COPY apps/api/src apps/api/src
COPY apps/api/scripts apps/api/scripts
# Fonts for invoice PDFs.
COPY apps/api/assets apps/api/assets
# The request bodies are checked against the contract at run time.
COPY 03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json 03_api_contract/
COPY data/geography/geo-master.csv data/geography/
# Private uploads. A named volume mounted here takes this ownership, so the unprivileged user can write to it.
RUN mkdir -p /data/assets /app/data/geography/reports && chown -R node:node /data /app/data
USER node
EXPOSE 3000
CMD ["node", "apps/api/src/server.js"]
