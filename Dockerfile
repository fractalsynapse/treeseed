FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY apps/ apps/
COPY packages/ packages/
COPY profiles/ profiles/
COPY config/postgres/migrations/ config/postgres/migrations/
COPY config/deployment/ config/deployment/
COPY config/keycloak/themes/ config/keycloak/themes/
COPY scripts/prepare-sdk.ts scripts/prepare-sdk.ts
COPY tsconfig.json tsconfig.build.json ./
RUN npm run build && cp package-lock.json /tmp/treeseed-reviewed-lock.json \
    && npm prune --omit=dev && mv /tmp/treeseed-reviewed-lock.json package-lock.json

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /app
ENV NODE_ENV=production TREESEED_EXPORT_DIRECTORY=/var/lib/treeseed/exports
COPY --from=build --chown=node:node /app /app
RUN chmod +x /app/packages/sdk/dist/apps/cli/src/main.js \
    && ln -s /app/packages/sdk/dist/apps/cli/src/main.js /usr/local/bin/trsd
RUN install -d -o node -g node /var/lib/treeseed/exports
USER node
CMD ["trsd", "serve"]
