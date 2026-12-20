# TreeSeed architecture

TreeSeed runs three gateway apps in one Node.js process. The CLI app provides `trsd`, which reads the reviewed profile and mounts the selected apps, packages, and adapters in Cordis. TreeSeed ships a complete `publication` profile. TeamSeed’s `cooperative` profile extends `publication` and selects its own product contribution for catalogs, pages and request policies. Both profiles select the same core providers. TreeSeed owns the process, gateway implementations, and application build for both profiles. The Runtime package mounts the application through `application-runtime`. That plugin requires the Web, API, and MCP gateway providers and composes them over one operation registry and listener.

## Pre-split architecture audit

The shared pre-split commit `889526b` documents the original ownership in [TeamSeed’s architecture guide](https://github.com/fractalsynapse/treeseed/blob/889526b/docs/architecture.md). Its executable composition in [the original launcher](https://github.com/fractalsynapse/treeseed/blob/889526b/scripts/start.ts) mounted separate Astro, Hono, and MCP gateways over one Cordis context. The HTTP and MCP gateways dispatched through a common operation registry. TreeSeed restores those source boundaries while carrying forward the locked-profile launcher.

| Original boundary | TreeSeed source and responsibility |
| --- | --- |
| `apps/web` | [Web app](../apps/web/src/) owns the Astro build, [sitemap](../apps/web/specs/sitemap.yaml), browser entry points, and rendering interface. The `web-gateway` plugin provides `treeseedWebGateway` to Runtime. The selected profile supplies product presentation. |
| `apps/api` | [API gateway](../apps/api/src/gateway.ts) owns its [OpenAPI catalog](../apps/api/specs/openapi.yaml), HTTP request decoding, the publishing client, and the request policy interface. The `api-gateway` plugin provides `treeseedApiGateway`. |
| `apps/mcp` | [MCP gateway](../apps/mcp/src/gateway.ts) owns its [MCP catalog](../apps/mcp/specs/mcp.yaml) and protocol interfaces. The `mcp-gateway` plugin provides `treeseedMcpGateway` and maps tools and resources to the same operations as HTTP. |
| Added `apps/cli` | [CLI app](../apps/cli/src/main.ts) provides the `trsd` and `treeseed` commands and owns the [built-in command catalog](../apps/cli/src/catalog.ts). Plugins declare their commands in their TypeScript components. |
| `packages/access` | [Access](../packages/access/src/) owns identity adapters, browser session handling, and publishing request policy. |
| `packages/sdk` | [SDK](../packages/sdk/) owns extension declarations and the shared catalog loader. Each gateway and domain package owns the interfaces for the services it provides. |
| `packages/knowledge` | [Knowledge](../packages/knowledge/src/) owns documents, editions and comparison, relationship-aware reading, and artifact and XML codecs. |
| `packages/publication` | [Publication](../packages/publication/src/) owns collections, release review and lifecycle, exact public reads, and export delivery. |
| `packages/runtime` | [Runtime](../packages/runtime/src/) owns profile resolution, the Cordis Loader lifecycle, shared dispatch, transaction utilities, and the deployment migration runner. |
| `packages/ui` | [UI](../packages/ui/src/) owns shared presentation, Astro components, and themes. |
| `packages/workspace` | [Workspace](../packages/workspace/src/) owns shared workspace state and working-group access. |

The original founding, governance, and progress packages belong to TeamSeed. TreeSeed’s [publication profile](../profiles/publication/cordis.yml) registers the core providers and individual Web, HTTP, and MCP feature contributions. Derivatives inherit those contributions and select a different owner for a route, operation, component, or service by ID. TeamSeed adds plugins for cooperative founding, chambers, membership and representation, deliberation, ballots, decisions and adoption, OGSM, and progress.

## Independent service providers

| Cordis service | Owns |
| --- | --- |
| [`publishingWorkingGroups`](../packages/workspace/src/working-groups.ts) | Group records, membership and role checks. Directory operations and extension callers share its directory through `publishingDataAccess`. |
| [`publishingBooks`](../packages/knowledge/src/publishing-editions.ts) | Book and linked-edition behavior over the document version service. |
| [`publishingCollections`](../packages/publication/src/collections.ts) | Ordered exact editions, collection reviews, and release projections over the release service. |
| [`browserSessionStorage`](../packages/access/src/browser-sessions.ts) | Browser session persistence, expiry, rotation, and revocation. The consuming product controls its identity verification policy. |
| [`identityAccounts`](../packages/access/src/keycloak-accounts.ts) | Keycloak account adapter behind TreeSeed’s in-app credential management. The same plugin supplies `identityRealmPresentation` for realm presentation updates. |
| [`browserSignIn`](../packages/access/src/browser-flow.ts) | OIDC authorization, callback proof, native handler dispatch, and browser cookies. |
| [`accountWorkflows`](../packages/access/src/account-workflow.ts) | Reauthentication, credential and verified-address changes, and workspace sign-in settings. |
| [`publishingWorkflows`](../packages/publication/src/publishing-workflows.ts) | Record publication review, release and withdrawal, saved Markdown exports, current XML snapshot lifecycles, and Historical knowledge backup scheduling and archive assembly. |
| [`publishingTransfers`](../packages/publication/src/publishing-transfers.ts) | Standalone group XML exports, private import review and commit, installation backups, and logical restore. Registers its own migration. |
| [`publishingExportStorage`](../packages/knowledge/src/export-storage.ts) | Markdown and XML artifacts, retained files, and streamed archive storage. |

Books and collections authorize through the selected working-group provider. Collections obtain exact edition pins through the selected books provider. A derivative can use either contract from a new plugin or explicitly select a different provider for that service. Collection storage accepts the group identifier issued by the selected provider.

## Shared identity and workspace migrations

The publishing bundle includes the workspace records, identity records, and OIDC handoff migrations. A random browser token binds each OIDC handoff to its state and selected scope. TreeSeed consumes the handoff atomically and delegates the authenticated result to the profile’s identity policy.

The `workspace-sign-in` plugin owns the account-provider redirect, callback, ordinary reauthentication, link completion, and session rotation. A product supplies `workspaceSignInPolicy` with its paths, browser cookie names, broker configuration, and callbacks for setup, invitation and identity recovery decisions. The identity plugin supplies `workspaceIdentity` to compose issuer discovery, token verification and browser sessions from a product’s settings. TreeSeed Web assembles common workspace and account request context, including brand treatment, password-reset URLs and request-scoped session reads. [Sign-in policy](../packages/access/src/workspace-account-sign-in.ts) · [Workspace entry](../apps/web/src/shared-pages/workspace-entry.ts)

The identity schema owns the invitation account delivery queue. A product enqueues or retries in the same transaction as its invitation and supplies an eligibility projection and outcome callback. TreeSeed reserves jobs, records stale or completed attempts, and calls the product’s outcome callback in the queue transaction. [Invitation queue](../packages/access/src/invitation-queue.ts) · [Delivery worker](../packages/access/src/invitation-delivery.ts)

The `workspace-xml-import-operations` plugin binds stage, read, commit and receipt when a catalog selects them. Its `xmlImportPolicy` supplies the product’s proof, review inputs and post-commit behavior. The archive graph reader walks declared resources and applies TreeSeed’s scope and retention rules. Standalone transfers and workspace imports run the same archive write review and restore pipeline with their own record mappings. Historical knowledge restore uses `publishingDataAccess.historicalWorkspaceRestore`. The product supplies its logical records, administrator eligibility, and extension row hooks. TreeSeed checks the destination, reviews writes under a savepoint, restores shared rows and exact links, binds the verified administrator, and promotes retained artifacts inside the import transaction. [Restore service](../packages/knowledge/src/xml/historical-restore.ts)

A derivative binds workflow providers to its own approved route and operation IDs in a Cordis contribution. Identity policy supplies the participant lookup and rules for the verified provider claims. Publishing policy supplies authority, the public edition projection, and any product event to record in the release transaction. The shared services own preview digests, replay, exact release and export pins, and session verification. [Workflow providers](../packages/publication/src/publishing-workflows.ts) · [Identity provider](../packages/access/src/identity-plugin.ts)

The publication profile selects the gateway catalogs in the TreeSeed apps. Derivatives can inherit those catalogs and add routes, HTTP endpoints, MCP tools, and resources through plugin `catalogFragments`. A product with its own approved wire contract can select a full catalog with `catalog:product`. An independent `transport:application` selection controls request policy. The profile lock records each selected catalog or fragment’s content hash.

## Shared Web pages

A plugin can bind an approved address to an installed Astro page. The route contribution identifies the sitemap entry by ID and specifies the exported page as its `entrypoint`. It can set a fixed pattern or use the selected sitemap’s pattern. TreeSeed’s `catalogScoped` feature contributions are available when the product catalog selects their route or operation IDs. Exported pages live under `@fractalsynapse/treeseed/web/pages/`. A native handler can follow the page owner with `forPage` or stay with a selected operation through `forOperation`. The stock sign-in, download, and asset handlers stay available when a derivative swaps the library or workspace page.

A plugin can contribute a named Astro layout or panel through `webComponents`. A route declares its component requirements by ID. The resolver verifies the selected components and hashes the files into the profile digest. The Web app resolves each component for the Astro build. Components render the product's branding or domain panels. The request-context contribution maps authorized operations and profile data into the Web app's [page interfaces](../apps/web/src/shared-pages/context.ts). Navigation, filtering, exact reads, and recovery stay in the shared pages when they have the same behavior.

A derivative using TreeSeed’s `public-edition` route can set its approved address and supply `publicLayout` through its UI plugin. Its publication adapter supplies the authorized edition and citation presentation. TreeSeed handles the read, unavailable page and external redirect through the shared entry point. [SDK route contract](../packages/sdk/src/sdk.ts) · [Shared Web pages](../apps/web/src/shared-pages/)

## Assembly and delivery

1. `trsd plugin build` layers installed bundles and the selected profile’s Cordis patches, checks their dependencies and catalogs, and saves the profile lock. `trsd build` uses the same lock for the Astro build.
2. `trsd serve` validates the web build stamp, applies the [shared SQL baseline](../config/postgres/migrations/) and selected plugin migrations, and runs their preparation hooks in the same transaction. The PostgreSQL advisory lock serializes concurrent startups. `trsd migrate` is also available for running that transaction independently of the web build.
3. Migration files run in the order declared in the locked profile. Keep applied files in place and append new ones. Cordis service dependencies govern activation order. After migrations commit, the launcher mounts the application and opens the listener. The runtime dispatches HTTP and MCP requests to their gateway apps and sends browser routes to the selected Astro build. The standalone and TeamSeed profiles use the same dispatcher.

The [SDK package](../packages/sdk/) owns the [extension interfaces](../packages/sdk/src/sdk.ts) and npm metadata. The runtime validates [YAML profiles and ordered patches](../packages/runtime/src/profile-source.ts). The package build emits the gateway apps and domain packages into the installed artifact with the same directory boundaries. Its named exports and both CLI aliases remain the integration interface for external consumers.
