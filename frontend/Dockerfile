# builder: full deps + Next.js build
FROM node:26-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_STELLAR_NETWORK=$NEXT_PUBLIC_STELLAR_NETWORK
RUN npm run build

# dev: hot-reload server (used by docker-compose in development)
FROM node:26-alpine AS dev
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["npm", "run", "dev"]

# production: minimal standalone Next.js image
FROM node:26-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

# Pull in Alpine security fixes published since the base image was built
# (busybox HIGH CVEs fail the Trivy scan otherwise).
RUN apk upgrade --no-cache
ENV NEXT_TELEMETRY_DISABLED=1

# next build --standalone emits a self-contained server.js with all deps inlined
COPY --from=builder --chown=node:node /app/public              ./public
COPY --from=builder --chown=node:node /app/.next/standalone    ./
COPY --from=builder --chown=node:node /app/.next/static        ./.next/static

# The runtime only needs node. The package managers bundled with the base image
# are never used here and carry their own advisories into the image scan.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack     /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack     /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

USER node
EXPOSE 3000
CMD ["node", "server.js"]
