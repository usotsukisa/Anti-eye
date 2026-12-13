FROM node:24-slim

WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm install --workspace=@anti-eye/shared --workspace=@anti-eye/server --workspace=@anti-eye/web

COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web

RUN npm run build:shared && npm run build:web && npm run build:server

ENV NODE_ENV=production
ENV PORT=3847
ENV HOST=0.0.0.0
ENV ANTI_EYE_DB_PATH=/app/data/anti-eye.sqlite
ENV ANTI_EYE_WEB_DIST=/app/apps/web/dist

VOLUME ["/app/data"]
EXPOSE 3847

CMD ["node", "apps/server/dist/index.js"]
