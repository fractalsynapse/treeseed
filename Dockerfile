FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY packages/platform/ packages/platform/
COPY tsconfig.json treeseed.json treeseed.lock.json ./
RUN npm run build && npm prune --omit=dev

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
RUN chmod +x /app/packages/platform/dist/cli.js && ln -s /app/packages/platform/dist/cli.js /usr/local/bin/trsd
USER node
CMD ["trsd", "serve"]
