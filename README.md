# TreeSeed

TreeSeed is a publishing workspace for linked books and long-form documents. Working groups save exact editions, compare revisions, and publish ordered collections. Public readers can cite an exact release or download its Markdown. TeamSeed uses the TreeSeed runtime to add cooperative governance under its existing interfaces.

## Run the publishing application

Start the standalone stack with Docker Compose.

```sh
docker compose up --build --wait
```

Open [TreeSeed](http://127.0.0.1:4322). In the local [Keycloak console](http://127.0.0.1:18181), sign in as `local-admin` using the configured development password, select the `treeseed` realm, and provision a user for `TREESEED_ADMIN_EMAIL` (default `admin@treeseed.local`). Sign in as that verified user to create a group. Other users sign in with their verified email before the administrator grants group access. The signed-in Account link opens the Keycloak Account Console for profile, email, and password management. The included Mailpit inbox receives local verification and recovery mail. Stop the stack with `docker compose down` to retain both databases. [Mailpit](http://127.0.0.1:18184)

## Build and verify

```sh
npm ci
npm run build
npm test
npm run audit:publishing
```

The standalone audit uses fresh PostgreSQL and Keycloak volumes and Chromium under the same host lock as the TeamSeed audits. For Platfolio, see the [hosting guide](docs/platfolio.md).

The selected [publication profile](profiles/publication/cordis.yml) assembles the standalone site.

The [architecture](docs/architecture.md) explains how the CLI, Web, API, and MCP apps compose the publishing packages. The [SDK guide](packages/sdk/README.md) covers the CLI and extension interfaces. [Publishing browser routes](apps/web/specs/sitemap.yaml) · [HTTP API](apps/api/specs/openapi.yaml) · [MCP catalog](apps/mcp/specs/mcp.yaml) · [CLI catalog](apps/cli/src/catalog.ts) · [Split notes](docs/tree-seed-split.md)
