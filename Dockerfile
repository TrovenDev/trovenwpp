# Troven source build: Evolution 2.4.0-rc2, original lockfile + status ACK backport.
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS builder
RUN apk add --no-cache git ffmpeg bash openssl
WORKDIR /evolution
ENV HUSKY=0
COPY backend/package.json backend/package-lock.json ./
COPY backend/patches ./patches
RUN npm ci --no-audit --no-fund
COPY backend/ ./
COPY troven/ /opt/troven/
RUN node /opt/troven/apply-source.cjs /evolution
ARG DATABASE_PROVIDER=postgresql
ENV DATABASE_PROVIDER=$DATABASE_PROVIDER
RUN npm run db:generate
# Source compilation runs on the GitHub build host, never inside the production Compose.
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4
RUN apk add --no-cache tzdata ffmpeg bash openssl
ENV TZ=America/Sao_Paulo DOCKER_ENV=true
WORKDIR /evolution
COPY --from=builder /evolution/package.json /evolution/package-lock.json ./
COPY --from=builder /evolution/node_modules ./node_modules
COPY --from=builder /evolution/dist ./dist
COPY --from=builder /evolution/prisma ./prisma
COPY --from=builder /evolution/public ./public
COPY --from=builder /evolution/Docker ./Docker
COPY --from=builder /evolution/runWithProvider.js ./runWithProvider.js
COPY --from=builder /evolution/tsup.config.ts ./tsup.config.ts
COPY --from=builder /evolution/LICENSE ./LICENSE
COPY NOTICE-TROVEN.txt ./NOTICE-TROVEN.txt
COPY --from=builder /opt/troven/ /opt/troven/
# Original Troven UI, authored independently of upstream compiled manager.
COPY console/ ./manager/dist/
COPY VERSION ./manager/dist/assets/version.txt
RUN chmod +x ./Docker/scripts/*.sh && sed -i 's/\r$//' ./Docker/scripts/*.sh
EXPOSE 8080
LABEL org.opencontainers.image.title="Troven WPP" troven.evolution="2.4.0-rc2" troven.baileys="7.0.0-rc.9"
ENTRYPOINT ["/bin/bash", "-c", ". ./Docker/scripts/deploy_database.sh && npm run start:prod"]
