# TreeSeed architecture

TreeSeed ships a complete `publication` profile. The CLI selects providers and the Runtime composes the Web, API, and MCP gateways through Cordis. Downstream profiles consume the SDK and contribute policy or explicitly select replacements by stable ID.

## Application and package boundaries

| Boundary | TreeSeed source and responsibility |
| --- | --- |
| `apps/web` | [Web app](../apps/web/src/) owns the Astro build, [sitemap](../apps/web/specs/sitemap.yaml), browser entry points, and rendering interface. The `web-gateway` plugin provides `treeseedWebGateway` to Runtime. The selected profile supplies product presentation. |
| `apps/api` | [API gateway](../apps/api/src/gateway.ts) owns its [OpenAPI catalog](../apps/api/specs/openapi.yaml), HTTP request decoding, the publishing client, and the request policy interface. The `api-gateway` plugin provides `treeseedApiGateway`. |
| `apps/mcp` | [MCP gateway](../apps/mcp/src/gateway.ts) owns its [MCP catalog](../apps/mcp/specs/mcp.yaml) and protocol interfaces. The `mcp-gateway` plugin provides `treeseedMcpGateway` and maps tools and resources to the same operations as HTTP. |
| `apps/cli` | [CLI app](../apps/cli/src/main.ts) provides the `trsd` and `treeseed` commands and owns the [built-in command catalog](../apps/cli/src/catalog.ts). Plugins declare their commands in their TypeScript components. |
| `packages/access` | [Access](../packages/access/src/) owns identity adapters, browser session handling, and publishing request policy. |
| `packages/sdk` | [SDK](../packages/sdk/) owns extension declarations and the shared catalog loader. Each gateway and domain package owns the interfaces for the services it provides. |
| `packages/knowledge` | [Knowledge](../packages/knowledge/src/) owns documents, editions and comparison, relationship-aware reading, and artifact and XML codecs. |
| `packages/publication` | [Publication](../packages/publication/src/) owns collections, release review and lifecycle, exact public reads, and export delivery. |
| `packages/runtime` | [Runtime](../packages/runtime/src/) owns profile resolution, the Cordis Loader lifecycle, shared dispatch, transaction utilities, and the deployment migration runner. |
| `packages/ui` | [UI](../packages/ui/src/) owns shared presentation, Astro components, and themes. |
| `packages/workspace` | [Workspace](../packages/workspace/src/) owns shared workspace state and working-group access. |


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

## Cordis workflow defaults

TreeSeed owns scoped project records and the projects directory, including title search, stable order, signed cursors and exact detail reads. A project policy can narrow the scoped rows and add fields or an order key. TreeSeed also executes project writes and owns revision checks and replay. Workspace dashboard assembly orders an editor’s document drafts and calculates a resume link. An extension can supply a different authorized draft scope and add its own tasks. [Project reader](../packages/workspace/src/project-reader.ts) · [Workspace dashboard](../packages/workspace/src/dashboard-operations.ts)

TreeSeed assembles notice feeds from typed record sources and owns preference persistence, paging, read marks, unread counts and delivery. A notice policy selects eligible records and supplies topics, audience rules and presentation. The `publication` profile supplies a working release notice policy through the same `workspaceNoticeFeed` provider used by derivatives. [Notice feed](../packages/workspace/src/notice-feed.ts) · [Release notices](../packages/workspace/src/publishing-notices.ts)

The HTTP gateway policy resolves protected paths from the active OpenAPI catalog. TreeSeed sets the default response-cache directives and controls session and CSRF processing. A profile can add operation-specific cache rules and authorize browser-only context for particular operations. The backup worker obtains the workspace, archive identity and transaction time before it requests extension records. The graph uses logical wire names and typed record stores. Each extension binds its own relations and supplies any supplemental evidence through a batched reader. [Workspace transport](../apps/api/src/workspace-transport.ts) · [Archive workflow](../packages/knowledge/src/xml/historical-workflow.ts)

## Shared identity and workspace migrations

The publishing bundle includes the workspace records, identity records, and OIDC handoff migrations. A random browser token binds each OIDC handoff to its state and selected scope. TreeSeed consumes the handoff atomically and delegates the authenticated result to the profile’s identity policy.

The `workspace-sign-in` plugin owns the account-provider redirect, callback, ordinary reauthentication, link completion, and session rotation. A product supplies `workspaceSignInPolicy` with its paths, browser cookie names, broker configuration, and callbacks for setup, invitation and identity recovery decisions. The identity plugin supplies `workspaceIdentity` to compose issuer discovery, token verification and browser sessions from a product’s settings. TreeSeed Web assembles common workspace and account request context, including brand treatment, password-reset URLs and request-scoped session reads. [Sign-in policy](../packages/access/src/workspace-account-sign-in.ts) · [Workspace entry](../apps/web/src/shared-pages/workspace-entry.ts)

A bundled plugin can declare `defaultProvider: true` for services with a working stock policy. The resolver uses the default when no ordinary provider is declared. Multiple ordinary providers still require explicit selection. The bundled issuer, sign-in, notice, workspace directory and administration, document, search, release, project, and export policies use this mechanism.

The identity schema owns the invitation account delivery queue. A product enqueues or retries in the same transaction as its invitation and supplies an eligibility projection and outcome callback. TreeSeed reads queued IDs in order, requests eligible enrollment records in batches, and records stale or completed attempts. The product supplies the eligible records and outcome callback inside the queue transaction. [Invitation queue](../packages/access/src/invitation-queue.ts) · [Delivery worker](../packages/access/src/invitation-delivery.ts)

The `workspace-xml-import-operations` plugin binds stage, read, commit and receipt when a catalog selects them. Its `xmlImportPolicy` supplies the product’s proof, review inputs and post-commit behavior. The archive graph reader walks declared resources and applies TreeSeed’s scope and retention rules. Standalone transfers and workspace imports run the same archive write review and restore pipeline with their own record mappings. Historical knowledge restore uses `publishingDataAccess.historicalWorkspaceRestore`. The product supplies its logical records, administrator eligibility, and extension row hooks. TreeSeed checks the destination, reviews writes under a savepoint, restores shared rows and exact links, binds the verified administrator, and promotes retained artifacts inside the import transaction. [Restore service](../packages/knowledge/src/xml/historical-restore.ts)

A derivative binds workflow providers to its own approved route and operation IDs in a Cordis contribution. Identity policy supplies the participant lookup and rules for the verified provider claims. Publishing policy supplies authority, the public edition projection, and any product event to record in the release transaction. The shared services own preview digests, replay, exact release and export pins, and session verification. [Workflow providers](../packages/publication/src/publishing-workflows.ts) · [Identity provider](../packages/access/src/identity-plugin.ts)

The publication profile selects the gateway catalogs in the TreeSeed apps. Derivatives can inherit those catalogs and add routes, HTTP endpoints, MCP tools, and resources through plugin `catalogFragments`. A product with its own approved wire contract can select a full catalog with `catalog:product`. An independent `transport:application` selection controls request policy. The profile lock records each selected catalog or fragment’s content hash.

Shared operation providers assemble the document, release, public reader, Markdown and XML services from the selected Cordis contracts. The publication profile supplies working policies for the publishing workspace, including signed-in access and group roles. A derivative can contribute scope, record fields, validation and presentation through the relevant Cordis service. The public reader and XML operations own their own snapshot selection, cursor, write and download lifecycles. The document edition service owns shared locks on its records. Read projections support compound queries without granting extensions write or lock access.

The notice inbox shares preference, audience, paging, and read-mark behavior across publication notices and queued workspace notices. An account page can read through the same mounted workspace feed as the notice operations. The broker configuration and test-sign-in paths also share one selected workflow and store.

The installed-identity provider runs OIDC discovery, mounts browser sessions, and manages optional realm presentation. Account assembly mounts sign-in settings, credentials, identity linking, and the recovery case lifecycle. The standalone and workspace HTTP sign-in handlers use the same mounted sign-in service. The default policy signs in a verified publishing account and restores any saved group grants. Workspace account policies can add broker checks, setup, linking and recovery. The account models still use separate participant projections. An extension with a workspace account catalog supplies its provider settings, role and disposition policy, record fields, and continuation rules. It can consume the same recovery service for browser callbacks. [Installed identity](../packages/access/src/installed-identity.ts) · [Workspace account assembly](../packages/access/src/workspace-account-assembly.ts)

TreeSeed mounts capability and sponsored grant operations against its grant stores. Their policies can limit delegation, describe allowed participants and targets, and add audit or list projections. Operation binding happens after Cordis mounts the selected providers, so extensions can contribute those policies in any order that satisfies service dependencies. Invitation delivery reserves eligible jobs and manages the provider’s account setup client. The invitation policy supplies the records to deliver, allowed return addresses, and callbacks for its own records. [Capability grants](../packages/workspace/src/capability-grant-operations.ts) · [Sponsored grants](../packages/access/src/sponsored-grant-operations.ts) · [Invitation delivery](../packages/access/src/invitation-delivery.ts)

The publication profile resolves workspace recovery, broker administration, invitation delivery, and Historical knowledge from bundled policies. Its account access pages use the shared recovery and connection services. Local sign-in registers the verified participant and its linked identity. Recovery records a reviewed disposition after both accounts provide fresh proof. Broker connections use deployment-provisioned references and require a successful check of the saved revision.

The invitation plugin stores group invitations and uses the shared Cordis delivery worker. It pins the enrolled subject before a recipient can accept and the working-group service applies the grant in the invitation’s transaction. Historical knowledge uses the shared backup series, job, snapshot, and artifact services. The publication archive adapter supplies the installation record graph in the same XML format read by its restore workflow. [Workflow inventory](workflows.md)

The document version service builds scoped snapshots, combines them with authorized extension evidence, and selects exact editions and export pins. Markdown export can enrich selected editions through a renderer contribution. XML template pages can reuse the shared preview, publication, and withdrawal controls and supply their own record counts and labels. Domain data services accept the current transaction and return scoped records, batched names, edition facts, and publication audit pages. [Document versions](../packages/knowledge/src/documents.ts) · [Markdown export](../packages/publication/src/workspace-markdown.ts) · [Template controls](../packages/ui/src/exports/KnowledgeTemplatePublication.tsx) · [Publication audit](../packages/publication/src/release-audit.ts)

## Standalone agent access

Enrollment uses `TREESEED_MCP_AGENTS`, a JSON list of `{ "subject", "client", "name", "sponsor" }` objects. Each entry identifies the dedicated OIDC service account subject, its client ID, the name displayed to people, and the sponsor's TreeSeed participant ID. The sponsor signs in first to establish that participant record. Configure the identity provider to issue service access tokens for the `treeseed-mcp` audience. The agent sends its access token as an authorization bearer token to `/mcp`. Keep client credentials in the agent's secret storage. Enrollment config contains identifiers only. An empty list leaves the anonymous exact-release resource available.

The publishing agent provider resolves the enrolled identity and sends scoped requests to the sponsor's People tab. Approval binds the existing grant record to the exact edition, working group, agent, and expiry. An optional one-use limit is consumed under the same database lock that guards revoke. A retry with the same key can read the same edition while the grant and sponsor's access remain valid. Agent permission operations share the registry and schemas with the other applications. The standalone HTTP gateway accepts browser credentials for human operations. Agent credentials enter through MCP.

The Knowledge provider stores private reference locators by owner. The browser uses the signed-in reader, and MCP uses the enrolled agent’s sponsor. A private agent save uses the same exact-edition and grant locks that protect a read. Saved pointers are resolved under current visibility when the list is opened. Publication owns the revisioned homepage collection order and intersects it with the current public library on each anonymous visit.

Run `npm run audit:publishing -- agent-access` to exercise the People tab and MCP with disposable Keycloak service accounts. The initial `knowledge:read` capability delivers exact saved editions. Provisioning and sponsor enrollment are installation tasks. Additional capabilities need their own resource checks and contract entries.

## Publishing discovery and citations

The standalone browser and MCP share the publishing search provider. The public home searches the current, non-withdrawn collection releases. Workspace pages add saved editions from the user's visible groups and keep edition and group filters in the cursor scope. For MCP workspace search, the provider fetches only exact editions in the agent's currently valid reusable grants. Single-use grants remain available through the exact-edition read operation.

Public MCP release resolution and passage retrieval check the same published record as the reader. Search results and citations use the edition and section keys from the Markdown reader. Section links retain the exact edition and, for public books, the exact release. Recent publications and withdrawals can change the current address. The exact address remains governed by the saved release's availability.

[Discovery and reading contracts](design-index.md#search-and-exact-reading)

## Private book drafts

The Knowledge draft provider owns revisioned outlines and planning notes. It locks a draft and its owner’s editor authority before committing the selected revision using the existing book version service, then records the exact result in the same transaction. The edition’s Markdown carries stable outline anchors for existing readers and transfers. The separate draft retains the notes. Draft-only agent grants are bound to the draft, enrolled service identity, and owner. Revocation and edition saves serialize on the same draft record.

[Draft contracts](design-index.md#private-book-draft)

## Sources and section media

The Knowledge evidence provider owns working-group sources, passages, folders, and uploaded bytes. Stable library records point at immutable revisions. Removing a source or passage updates discovery while previous editions keep the revision pair in each citation. The edition commit indexes citation uses against the exact book and section in the same transaction.

The section editor writes managed links into ordinary Markdown. The reader resolves only revisions in the book’s working group. Public file delivery verifies the exact live release, the referenced revision, and the upload’s sharing choice. Workspace originals and unpublished excerpts remain scoped by group. The MCP evidence tools use the draft lock and an explicit option on the owner’s grant. Contracted agents can capture new group evidence but shared library management uses the browser.

[Source and media contracts](design-index.md#sources-and-section-media) · [Browser and MCP replay](../tests/publishing/evidence.test.mts)

## Shared Web pages

A plugin can bind an approved address to an installed Astro page. The route contribution identifies the sitemap entry by ID and specifies the exported page as its `entrypoint`. It can set a fixed pattern or use the selected sitemap’s pattern. TreeSeed’s `catalogScoped` feature contributions are available when the product catalog selects their route or operation IDs. Exported pages live under `@fractalsynapse/treeseed/web/pages/`. A native handler can follow the page owner with `forPage` or stay with a selected operation through `forOperation`. The stock sign-in, download, and asset handlers stay available when a derivative swaps the library or workspace page.

A plugin can contribute a named Astro layout or panel through `webComponents`. A route declares its component requirements by ID. The resolver verifies the selected components and hashes the files into the profile digest. The Web app resolves each component for the Astro build. The publication profile provides defaults for the workspace, project, sign-in, public reader, and public page layouts. A regular contribution takes precedence over a default for its slot. Conflicting regular contributions require a profile selection. Components render the product's branding or domain panels. The `documentEditor` slot ships a default editor with shared fields, section controls, saved-draft retries, and stale-base recovery. Derivatives can use those same controls in a targeted editor contribution. The publication profile provides the default page context. It resolves routes and operations from the selected catalogs, checks the browser session, and dispatches reads through the mounted gateways. A derivative can supply its own page projections and reuse the same rendering. Workspace shell elements carry a stable `data-workspace-shell` attribute so extension styles can match the shell without depending on Astro’s generated attributes. The workspace, search, account, and notices bindings prefer the shared page when its operation is selected. Record evidence labels and specialized layouts arrive through presentation contributions. TreeSeed renders recovery review and the public XML template catalog, including paging, unavailable states, and download metadata. [Shared page interfaces](../apps/web/src/shared-pages/context.ts)

A derivative using TreeSeed’s `public-edition` route can set its approved address and supply `publicLayout` through its UI plugin. Its publication adapter supplies the authorized edition and citation presentation. TreeSeed handles the read, unavailable page and external redirect through the shared entry point. [SDK route contract](../packages/sdk/src/sdk.ts) · [Shared Web pages](../apps/web/src/shared-pages/)

## Assembly and delivery

1. `trsd plugin build` layers installed bundles and the selected profile’s Cordis patches, checks their dependencies and catalogs, and saves the profile lock. `trsd build` uses the same lock for the Astro build.
2. `trsd serve` validates the web build stamp, applies the [shared SQL baseline](../config/postgres/migrations/) and selected plugin migrations, and runs their preparation hooks in the same transaction. The PostgreSQL advisory lock serializes concurrent startups. `trsd migrate` is also available for running that transaction independently of the web build.
3. Migration files run in the order recorded in the profile lock. Preserve applied entries and declare new migrations in `appendedMigrations` with increasing filename numbers. The runtime resolves them after the original migrations from all selected plugins, including plugins in derived profiles. Cordis service dependencies govern activation order. After migrations commit, the launcher mounts the application and opens the listener. The runtime dispatches HTTP and MCP requests to their gateway apps and sends browser routes to the selected Astro build. The dispatcher serves the standalone and derived profiles.

The [SDK package](../packages/sdk/) owns the [extension interfaces](../packages/sdk/src/sdk.ts) and npm metadata. The runtime validates [YAML profiles and ordered patches](../packages/runtime/src/profile-source.ts). The package build emits the gateway apps and domain packages into the installed artifact with the same directory boundaries. Its named exports and both CLI aliases remain the integration interface for external consumers.

## Deployment kit and audits

The installed CLI reads `deployment.yml` for the application port, local identity settings, Keycloak theme overlay, and hosted environment. `trsd deployment render` generates the local and hosted Compose files and the Platfolio hosting manifest. Use `consumerImage: true` to generate the Docker recipe for an SDK consumer. Commit the generated manifests so Platfolio can import them directly. `trsd deployment check` detects stale generated files in CI.

TreeSeed uses the generated `compose.platfolio.yaml` for private installations and as the source of its Platforms release. The hosted dependency declarations live in `deployment.yml`. [Platfolio deployment](platfolio.md)

`trsd deployment prepare` verifies the manifests and stages the PostgreSQL initializer, Keycloak realm, and identity build context under `.treeseed-deploy/`. The shared theme provides fonts and common sign-in and recovery forms. A profile supplies its theme shell, assets, provider settings, and any specialized templates. Local startup uses `docker compose up --build --wait`. Hosted startup consumes the managed PostgreSQL outputs and an external issuer. The same launcher applies all selected Cordis migrations before readiness. [Deployment settings](../deployment.yml) · [Kit assets](../config/deployment) · [CLI implementation](../apps/cli/src/deployment)

The SDK includes the single-stack audit harness. It holds the host audit lock, selects the reviewed image, prepares the identity context, manages Compose resources, and tears them down. An application supplies its test suite and fixture settings. The publishing suite covers the standalone account, access, edition and collection, Markdown, and XML workflows. [Audit harness](../config/deployment/audit.sh) · [Publishing suite](../tests/publishing/audit.sh)
