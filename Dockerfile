# Perth Trains Live - zero-dependency Node server
FROM node:22.11.0-alpine3.20

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    TZ=Australia/Perth

# unzip: used by the GTFS build; tzdata: so container logs show Perth time
RUN apk add --no-cache unzip tzdata

WORKDIR /app
COPY server.mjs ./
COPY build ./build
COPY public ./public
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
EXPOSE 8080
VOLUME ["/app/data"]

# First start downloads the timetable (~30 MB) and builds it, so allow a long start period
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1

CMD ["node", "server.mjs"]
