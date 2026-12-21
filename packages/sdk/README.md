# TreeSeed SDK

TreeSeed is the service integrator for publishing applications. The npm package requires Node.js 24 and includes the Cordis runtime, CLI, Astro host, HTTP and MCP gateways, shared PostgreSQL migrations, and a standalone publishing product.

## Select a profile

Install a reviewed version of `@fractalsynapse/treeseed` with npm. Both CLI aliases use the same launcher.

```sh
npx trsd --profile publication init
npx trsd profile list
npx trsd --profile publication plugin build
npx trsd --profile publication build
npx trsd --profile publication serve
```

A deployment stores each profile in `profiles/<name>/cordis.yml`. The CLI automatically selects a sole profile. With several profiles, use `--profile <name>` or set `TREESEED_PROFILE`. Select one profile for each built and deployed application. `trsd serve` applies its migrations before accepting traffic. The standalone Compose stack provides PostgreSQL, Keycloak and Mailpit. [TreeSeed repository](https://github.com/fractalsynapse/treeseed)

## Extend a profile

The installed publication bundle includes its services and publishing site. Bundles load in listed order, then the profile applies its patches in order. Register a module with a stable ID and an optional configuration value. Later patches can set `disabled` or assign a complete new `config` value to an existing ID.

```yaml
# profiles/archive/cordis.yml
bundles:
  - "@fractalsynapse/treeseed/profiles/publication"
patches:
  - insert:
      - id: archive
        name: ../../packages/archive/src/plugin.ts
        config:
          collection: annual
```

Install plugin packages with npm and use the package name or exported subpath as `name`. Relative module paths resolve from the YAML file that inserts them. The publication profile inherits feature plugins for default pages, operations, and adapters. Add a page, HTTP operation, or MCP binding through a plugin's `catalogFragments` alongside the matching implementation. Sitemap fragments add `routes`. OpenAPI fragments add `paths` and `components`. MCP fragments add `tools`, `resources`, and `bindings.browserOnly`. The resolver checks the assembled contracts and locks every source file.

A product with existing reviewed catalogs can select its complete catalog through `replace: { "catalog:product": product-plugin }` and select its transport policy independently with `transport:application`. Catalog-scoped handlers and pages participate when their IDs appear in the selected catalog. An inherited route can take its path directly from that catalog. Native handlers can follow their owning page with `forPage` or stay with a selected operation through `forOperation`. A derivative can explicitly select one provider for a shared capability with `replace: { "service:publishingWorkingGroups": alternate-groups }`. Routes, operations, and component slots use the same convention with `route:`, `operation:`, and `component:` keys.

Use `trsd plugin add <id> <module> [--config <yaml>]`, `trsd plugin update <id> --config <yaml>`, or `trsd plugin remove <id>` to edit the selected profile. Use npm to install or update the actual packages. Review the YAML profile, generated `cordis.lock.yml`, and npm lock together. Rebuild the lock and Astro output before restarting the application.

## Write a Cordis component

Export an ordinary Cordis function, class, or object to provide services. Declare the services you provide and use `inject` for dependencies so TreeSeed can validate and order the selection. Use the SDK’s `definePlugin` for application contributions and `defineOperations` or `defineCommands` for named handler factories. Put resource paths beside their owning module and resolve them from that module’s directory. Keep module imports free of startup work and attach disposable work with Cordis `ctx.effect()`.

```typescript
import { defineCommands, definePlugin } from '@fractalsynapse/treeseed/sdk';

export default definePlugin({
  configSchema: {
    type: 'object',
    properties: { collection: { type: 'string' } },
    required: ['collection'],
    additionalProperties: false,
  },
  commands: defineCommands(
    (_ctx, config) => config as { collection: string },
    { 'archive show': ({ collection }) => () => console.log(collection) },
  ),
});
```

- **API and MCP.** Declare an operation handler in `defineOperations` and include the operation and bindings in the product catalogs. Both gateways share the operation registry and product authorization.
- **CLI.** Register top-level or space-separated command IDs in `defineCommands`. Use `commandRequires` to select each command’s dependency scope. For example, invoke the sample directly with `trsd --profile archive archive show`. The launcher selects the longest command path and passes along the remaining arguments. Commands can run before the Web build.
- **Web.** Declare Astro entry points with stable route IDs and approved paths. The product plugin contributes the sitemap, OpenAPI and MCP catalogs, presentation, and request policy. Declare native routes and request context in the owning component. A native GET handler sharing a page path must declare fallthrough. Shared components include `ui/PageFrame.astro`, `ui/BookReader.astro`, and `ui/EditionHeading.astro`.
- **Database.** Declare ordered SQL paths in `migrations`. Use `prepareRequires` to select dependencies for `prepare(transaction, context, config)`, which runs within the migration transaction and must tolerate repeated starts. The existing ordered migration ledger is verified before readiness. `trsd migrate` can run the transaction independently.
- **Service adapters.** Depend on the injected contracts for working groups, books, collections, or document versions. Pass the current transaction when a core write is part of a larger operation.

Use `inputs` to declare local service, component and asset roots. The lock covers those files, product catalogs, migrations, selected modules and the installed dependency lock. `trsd plugin list`, `inspect`, and `check` load definitions without mounting services. `trsd plugin build` writes the resolved lock, and Cordis Loader mounts the components in that plan at startup. TreeSeed verifies the Astro stamp against the same plan.

The `application-runtime` plugin composes the selected Web, API and MCP Cordis gateways. Each gateway owns its catalog and gateway interface. An explicit provider replacement can change one gateway while retaining the common operation registry and launcher.

## Package interfaces

- `/sdk`, `/runtime`, and `/profile` define and compose Cordis plugins. `/profiles/publication` exports the bundled YAML profile.
- `/identity`, `/identity/browser`, `/identity/session-tokens`, and `/identity/accounts` cover OIDC, browser sessions, and the Keycloak account adapter. The standalone app manages usernames, verified email changes, passwords, and notice preferences in its own workspace.
- `/contracts` and `/operations` compile catalogs and dispatch contracted operations. `/web/gateway`, `/transport`, and `/mcp` expose the respective gateway contracts. The matching `/web/gateway-plugin`, `/api/gateway-plugin`, and `/mcp/gateway-plugin` modules expose the default Cordis providers.
- `/publishing`, `/publishing/release-service`, `/publishing/reader`, `/publishing/export`, and `/documents` implement exact editions, reviews, releases, public reads and export.
- `/working-groups`, `/publishing/books`, `/publishing/collections`, and `/publishing/export-storage` expose the service contracts and providers for those capabilities.
- The `publishingDataAccess` service provides `readProjection` for joining shared records in one statement, `workspaces.pageWorkspaceRecords` for signed workspace pagination, and `identityRestore` for restoring an identity within a caller’s transaction.
- `/postgres`, `/migrations`, `/idempotency`, `/digest`, `/artifacts`, and `/xml/snapshots` support shared transactional writes and artifact generation.
- `/astro`, `/client`, `/reader`, `/book-sections`, `/editions`, and `/theme.css` support the shared web and book interfaces.

## Select installed catalogs

A product can reference its sitemap, OpenAPI catalog and MCP catalog by relative package path or by an installed npm export. TreeSeed hashes the resolved catalog files in the profile lock. Derivatives supply their own catalogs and Cordis bindings. The standalone profile uses the publishing app catalogs.

The bundled `oidcHandoffs` service issues and consumes single-use browser handoffs in the selected profile scope. Pass the OIDC state, verifier and nonce and only the continuation fields the product needs. Keep admission, recovery disposition and account linking decisions in the product plugin.

## Reuse account, workspace, and publishing UI

Use the exported Astro components and React controls from the owning package. Pass the selected product’s route bindings, labels, and scoped operation endpoints. Mount the page through the profile’s Web contribution.

- Account pages can use `/ui/account/AuthPanel.astro`, `/ui/account/SignInChoices`, `/ui/account/AccountLinks`, and `/ui/account/NoticeList.astro`. Identity adapters retain product-specific account binding and recovery decisions. TreeSeed supplies continuation proof, provider settings, grant storage, and recovery case persistence.
- Workspace pages can use `/ui/workspace/WorkspaceShell.astro`, `/ui/workspace/RecordRows.astro`, `/ui/workspace/CollectionPager.astro`, and `/ui/workspace/RecordCommand`. Supply authorized navigation, UI actions, and data projected by the selected service. Product-scoped grants and notice topics can use the shared workspace repositories.
- The publication profile supplies the `workspaceLayout`, `projectLayout`, `authLayout`, `publicLayout`, and `publicPageFrame` slots. Add a `webComponents` entry for an individual slot to customize it. A shared route still needs its declared domain panels and page data.
- `/reader` handles Markdown headings and Unicode passage offsets. Supply `ReaderOptions.paragraphHeading` for a custom section convention. Use the same options when validating a saved selection, and expose them through `SharedPageContext.readerOptions` for shared pages.
- Publishing pages can use `/ui/reader/PublicEdition.astro`, `/ui/authoring/EditionText.astro`, `/ui/authoring/SectionDiff`, and `/ui/publication/PublicationControls`. Supply exact edition links, the publication policy, and any related records. `/publishing/public-pack` assembles a public Markdown pack from approved shelves and release projections.

## Reuse publishing transfers

The standalone profile registers `publishingTransfers` for private edition and collection import, XML export, and installation backup and restore. A derivative can reuse the service or register its own product behavior. Use `./xml/read` to validate uploads against the product's namespace and permitted XML profiles, `./xml/archive-files` to retain and verify content-addressed artifacts, `./xml/backup-worker` to run a serialized backup job, `./xml/review` to validate restore writes before confirmation, and `./xml/current-series` to manage authorized rolling and exact snapshots. Existing `./xml/format`, `./xml/snapshots`, and the injected `publishingExportStorage` service own shared encoding, snapshot, and download storage.

A derivative with a separate XML storage adapter can disable `publishing-transfers` while keeping other publishing features mounted. It can keep the common format, artifact, and review interfaces while supplying its own record graph, authorization rules, and schema. This leaves the publishing transfer migration confined to profiles that select that service.

## Local deployment kit

Add a `deployment.yml` to the installation with the local service settings and realm options. Omit the theme paths to use the packaged TreeSeed theme, or supply the product overlay and assets. Run `trsd deployment render` when these values change and commit the generated manifests. Run `trsd deployment prepare` before `docker compose up --build --wait` to stage the local identity context. Run `trsd deployment check` in the installation’s tests. The hosted manifests are ready to import from the reviewed tagged checkout. [Publication example](../../deployment.yml) · [Deployment architecture](../../docs/architecture.md#deployment-kit-and-audits)

A derivative can invoke the shared audit harness as `sh node_modules/@fractalsynapse/treeseed/dist/config/deployment/audit.sh ./tests/audit/suite.sh`. The suite calls `audit_begin` before building and starting its services. It uses `audit_build`, `audit_up`, and `audit_reset` to exercise fresh and retained state under one host lock. The SDK handles teardown. [Publishing suite](../../tests/publishing/audit.sh)
