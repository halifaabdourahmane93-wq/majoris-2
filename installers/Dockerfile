FROM node:22-alpine
WORKDIR /app
COPY . .
ENV MAJORIS_HOST=0.0.0.0
ENV MAJORIS_PORT=7777
EXPOSE 7777
CMD ["node", "cli.mjs", "start", "--host", "0.0.0.0", "--port", "7777"]
