# TreeSeed

TreeSeed is a publishing workspace for linked books and long-form documents. Working groups save exact editions, compare revisions, and publish ordered collections. Public readers can cite an exact release or download its Markdown. TeamSeed uses the TreeSeed runtime to add cooperative governance under its existing interfaces.

## Run the publishing application

Start the standalone stack with Docker Compose.

```sh
docker compose up --build --wait
```

Open [TreeSeed](http://127.0.0.1:4322). In the local [Keycloak console](http://127.0.0.1:18181), sign in as `local-admin` using the configured development password, select the `treeseed` realm, and provision a user for `TREESEED_ADMIN_EMAIL` (default `admin@treeseed.local`). Sign in as that verified user to create a group. Other users sign in with their verified email before the administrator grants group access. Open **Account** in TreeSeed to manage your username, verified email, password, and notice preferences. The installation administrator can open **Workspace branding** from Account. The included Mailpit inbox receives local verification and recovery mail. Stop the stack with `docker compose down` to retain both databases. [Mailpit](http://127.0.0.1:18184)

## Move or recover a publishing workspace

Use **Import and export** from a working group to upload a Markdown book or TreeSeed XML, or to export selected editions as XML. The public reader also offers exact-release XML and Markdown. Imports create private books and collections for review before publication.

As installation administrator, open **Workspace → Import and export** to create and download a Historical knowledge backup. To recover or make a test copy, sign in as the administrator of an empty TreeSeed installation, upload the backup, and review the checksum before committing the restore. Existing publishing IDs, release order, withdrawals, and saved XML survive the move. The destination needs its own Keycloak accounts and environment configuration. [Import, export, and restore workflows](docs/workflows.md#import-xml-export-backup-and-restore)

## Build and verify

```sh
npm ci
npm run build
npm test
npm run audit:publishing
```

The standalone audit uses fresh PostgreSQL and Keycloak volumes and Chromium under the same host lock as the TeamSeed audits. For Platfolio, see the [hosting guide](docs/platfolio.md).

To rehearse an XML backup across releases, set `TREESEED_TRANSFER_FIXTURES` to a private local directory. Run `npm run audit:publishing -- backup-source` with `TREESEED_AUDIT_IMAGE` set to the previous release. Run `npm run audit:publishing -- backup-restore` with the candidate image to exercise recovery and test copy on fresh isolated volumes.

The selected [publication profile](profiles/publication/cordis.yml) assembles the standalone site.

The architecture guide describes how the CLI, Web, API, and MCP apps compose the publishing packages. The SDK guide covers the CLI and extension interfaces. [Architecture](docs/architecture.md) · [SDK guide](packages/sdk/README.md) · [CLI catalog](apps/cli/src/catalog.ts) · [Split notes](docs/tree-seed-split.md)

The design index maps publishing workflows to the desktop and mobile mockups and the app-owned surface catalogs. [Design index](docs/design-index.md) · [Visual design](docs/design.md) · [Workflows](docs/workflows.md) · [Mockups](docs/mockups/README.md) · [Sitemap](docs/sitemap.yaml) · [HTTP API](docs/openapi.yaml) · [MCP catalog](docs/mcp.yaml)
