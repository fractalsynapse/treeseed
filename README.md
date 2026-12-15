# TreeSeed

TreeSeed is a publishing workspace for linked books and long-form documents. Working groups save exact editions, compare revisions, and publish ordered collections. Public readers can cite an exact release or download its Markdown. TeamSeed uses the TreeSeed runtime to add cooperative governance under its existing interfaces.

## Run the publishing application

Start the standalone stack with Docker Compose.

```sh
docker compose up --build --wait
```

Open [TreeSeed](http://127.0.0.1:4322). In the local [Keycloak console](http://127.0.0.1:18181), sign in as `local-admin` using the configured development password, select the `treeseed` realm, and provision a user for `TREESEED_ADMIN_EMAIL` (default `admin@treeseed.local`). Sign in as that verified user to create a group. Other users sign in with their verified email before the administrator grants group access. The included [Mailpit inbox](http://127.0.0.1:18184) receives local verification and recovery mail. Stop the stack with `docker compose down` to retain both databases.

## Build and verify

```sh
npm ci
npm run build:platform
npm test
npm run audit:publishing
```

The standalone audit uses fresh PostgreSQL and Keycloak volumes and Chromium under the same host lock as the TeamSeed audits. Use `npm run build:compat` and `npm run audit` for the inherited TeamSeed compatibility profile during the split. Its deployment lives in `compose.compat.yaml`. The publishing deployment image includes only publishing sources, shared runtime code, and the standalone migrations.

The [package README](packages/platform/README.md) covers the CLI and SDK. [Publishing browser routes](packages/platform/assets/publishing/sitemap.yaml) · [HTTP API](packages/platform/assets/publishing/openapi.yaml) · [MCP catalog](packages/platform/assets/publishing/mcp.yaml) · [Split notes](docs/tree-seed-split.md)
