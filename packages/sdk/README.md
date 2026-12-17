# TreeSeed SDK

TreeSeed is the service integrator for publishing applications. The npm package requires Node.js 24 and includes the Cordis runtime, CLI, Astro host, HTTP and MCP gateways, shared PostgreSQL migrations, and a standalone publishing product.

## Run the installed application

Install `@fractalsynapse/treeseed` at an exact version. The commands `trsd` and `treeseed` resolve the same launcher.

```sh
npx trsd init
npx trsd plugin build
npx trsd build
npx trsd serve
```

The installed `publication` profile offers the complete publishing application, including the gateway apps, default providers, and Web product. A derivative profile sets `"extends": "publication"` and declares additions under `plugins`. Set `product` to select the derivative’s complete catalog and presentation contribution. TreeSeed inherits the same service selection and assembles the new product. `trsd serve` applies the profile’s migrations before accepting traffic. Use the [TreeSeed repository](https://github.com/fractalsynapse/treeseed) for the standalone Compose stack and its Keycloak and Mailpit configuration.

## Add an extension

Install reviewed plugin packages at exact versions and select them with `trsd plugin add <package>@<version>`. Packages export their `package.json` and `treeseed-plugin.json` or a named `treeseed-plugin-<name>.json` selected as `<package>@<version>#<name>`. A deployment can keep its own manifests under `plugins/` and select each one with `trsd plugin add ./plugins/<name>.json`. A manifest can point to implementation in the same project, for example `"entry": "./../packages/reviews/src/plugin.ts"`. Use npm tarballs to rehearse unpublished versions in local development.

An SDK 2 plugin has `"sdk": 2` in its manifest and exports a default `definePlugin({ mount })`. Its manifest declares required and provided services, configuration schema, and contributed operations, commands, routes, and migrations. TreeSeed mounts required services in order. Register disposable resources with the Cordis context’s `effect` method.

- **API and MCP.** Add the operation to the approved OpenAPI catalog and its MCP tool or resource binding to the MCP catalog. Declare the ID in `operations` and return the handler from the plugin’s `operations(context, config)` export. TreeSeed uses the same operation registry and product authorization for both gateways.
- **CLI.** Declare a command ID in the manifest’s `commands` and return its handler from `commands(context, config)`. Set `commandRequires` for its dependency scope. The command can run before the Web build. Use a top-level name such as `report` or a space-separated path such as `report editions`. Invoke them directly as `trsd report` and `trsd report editions`. TreeSeed selects the longest command path and passes subsequent arguments to the handler.
- **Web.** Contribute an Astro entry point by stable route ID and approved path. The product plugin declares its sitemap, OpenAPI and MCP catalogs. TreeSeed injects the selected routes into its Astro host. Declare native handlers and request-context hooks in the manifest. A native GET on a page path must declare fallthrough. UI components include `ui/PageFrame.astro`, `ui/BookReader.astro` and `ui/EditionHeading.astro`. The reader takes product labels and relationship data and supports header and reference slots.
- **Database.** List ordered SQL paths in the manifest’s `migrations`. When the manifest sets `prepare: true`, `prepareRequires` selects its preparation dependencies. The plugin’s `prepare(transaction, context, config)` hook installs initial data in the same transaction and must tolerate repeated starts. The runner checks an ordered prefix during migration and an exact ledger at readiness. `trsd migrate` can also run this phase without a web build. SDK 2 installations require a fresh database.
- **Document versions.** Require `publishingDocumentVersions` when an extension adapts version operations. The service assigns version numbers, checks the selected base before writing and indexes exact editions and history. The extension selects its base and supplies access policy, content validation and response projection. Pass the current transaction when a version write belongs to a larger workflow.

Working groups, books and collections expose the independent Cordis services `publishingWorkingGroups`, `publishingBooks` and `publishingCollections`. Depend on those contracts to add behavior. Use an explicit replacement to select another implementation of the same contract. For example, `"replace": { "service:publishingWorkingGroups": "alternate-groups" }` selects the provider with manifest ID `alternate-groups`. Declare operation and route replacements with the same prefix convention.

Declare local service, component, and asset roots under `inputs` in the selected manifests. The lock includes the declared files, catalogs, migrations, and installed dependency lock. Build and runtime check imports against those inputs. Review the desired profile, plugin lock and npm lock together. `trsd plugin list`, `inspect`, and `check` read metadata without starting services. `trsd plugin build` promotes a reviewed selection to the lock. Bundle the installed dependencies, lock and matching web output together, then use a rebuild and restart to activate changes.

## Gateway providers

The `application-runtime` plugin takes `treeseedWebGateway`, `treeseedApiGateway`, and `treeseedMcpGateway` from Cordis. It configures all three with the selected product catalogs, request policies, and operation registry. A derivative can select a replacement for one gateway service using the same explicit profile replacement syntax as other providers. Each app defines its gateway contract and publishes its own manifest.

## Package interfaces

- `/sdk`, `/runtime`, and `/profile` define and compose plugins. `/sdk/catalog` provides the SDK's plugin manifest and profile schemas.
- `/identity`, `/identity/browser`, `/identity/session-tokens`, and `/identity/accounts` cover OIDC, browser sessions, and the Keycloak account adapter. The standalone app links to the realm’s Account Console.
- `/contracts` and `/operations` compile catalogs and dispatch contracted operations. `/web/gateway`, `/transport`, and `/mcp` expose the respective gateway contracts. The matching `/web/gateway-plugin`, `/api/gateway-plugin`, and `/mcp/gateway-plugin` modules expose the default Cordis providers.
- `/publishing`, `/publishing/release-service`, `/publishing/reader`, `/publishing/export`, and `/documents` implement exact editions, reviews, releases, public reads and export.
- `/working-groups`, `/publishing/books`, `/publishing/collections`, and `/publishing/export-storage` expose the service contracts and providers for those capabilities.
- `/postgres`, `/migrations`, `/idempotency`, `/digest`, `/artifacts`, and `/xml/snapshots` support shared transactional writes and artifact generation.
- `/astro`, `/client`, `/reader`, `/book-sections`, `/editions`, and `/theme.css` support the shared web and book interfaces.
