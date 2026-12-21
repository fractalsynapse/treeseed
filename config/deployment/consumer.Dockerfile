FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /app
ENV ASTRO_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN mkdir -p packages docs config/postgres/migrations && npm run build && cp package-lock.json /tmp/treeseed-reviewed-lock.json \
    && npm prune --omit=dev && mv /tmp/treeseed-reviewed-lock.json package-lock.json \
    && find packages -type d -name tests -prune -exec rm -rf {} +

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /app
ENV NODE_ENV=production TREESEED_EXPORT_DIRECTORY=/var/lib/treeseed/exports
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules/ node_modules/
COPY --from=build --chown=node:node /app/dist/ dist/
COPY --from=build --chown=node:node /app/packages/ packages/
COPY --from=build --chown=node:node /app/profiles/ profiles/
COPY --from=build --chown=node:node /app/config/postgres/migrations/ config/postgres/migrations/
COPY --from=build --chown=node:node /app/docs/ docs/
RUN install -d -o node -g node /var/lib/treeseed/exports
USER node
CMD ["./node_modules/.bin/trsd", "serve"]
