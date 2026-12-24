FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 git ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --chown=node:node package.json cli.mjs index.html manifest.webmanifest sw.js ./
COPY --chown=node:node daemon ./daemon
COPY --chown=node:node web ./web

USER node
ENV NODE_ENV=production \
    MAJORIS_HOST=0.0.0.0 \
    MAJORIS_PORT=7777 \
    MAJORIS_DATA_DIR=/home/node/.majoris

EXPOSE 7777
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7777/api/health || exit 1

CMD ["node", "cli.mjs", "start", "--host", "0.0.0.0", "--port", "7777"]
