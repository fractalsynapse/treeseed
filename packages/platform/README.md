# TreeSeed SDK

TreeSeed is the service integrator for publishing applications. The npm package requires Node.js 24 and includes the Cordis runtime, CLI, Astro host, HTTP and MCP gateways, shared PostgreSQL migrations, and a standalone publishing product.

## Run the installed application

Install `@fractalsynapse/treeseed` at an exact version. The commands `trsd` and `treeseed` resolve the same launcher.

```sh
npx trsd init --bundle publishing
npx trsd plugin build
npx trsd build
npx trsd migrate
npx trsd serve
```

The bundle includes the database, document versions, publishing and release services, identity, presentation, and application host. Run migrations with the database settings for the reviewed deployment. Use the [TreeSeed repository](https://github.com/fractalsynapse/treeseed) for the standalone Compose stack and its Keycloak and Mailpit configuration.

## Add an extension

Install reviewed plugin packages at exact versions and select them with `trsd plugin add <package>@<version>`. Packages export their `package.json` and `treeseed-plugin.json` or a named `treeseed-plugin-<name>.json` selected as `<package>@<version>#<name>`. A deployment can keep its own manifests under `plugins/` and select each one with `trsd plugin add ./plugins/<name>.json`. A manifest can point to implementation in the same project, for example `"entry": "./../packages/reviews/src/plugin.ts"`. Use npm tarballs to rehearse unpublished versions in local development.

An SDK 1 plugin exports a default `definePlugin({ mount })`. Its manifest declares required and provided services, configuration schema, and contributed operations, commands, routes, and migrations. TreeSeed mounts required services in order. Register disposable resources with the Cordis context’s `effect` method.

- **API and MCP.** Add the operation to the approved OpenAPI catalog and its MCP tool or resource binding to the MCP catalog. Declare the ID in `operations` and return the handler from the plugin’s `operations(context, config)` export. TreeSeed uses the same operation registry and product authorization for both gateways.
- **CLI.** Declare a command ID in the manifest’s `commands` and return its handler from `commands(context, config)`. Run it with `trsd command <name> [args]`.
- **Web.** Contribute an Astro entry point by stable route ID and approved path. Product plugins can contribute a web source, sitemap and additional catalog files. The packaged host builds and runs that source using the reviewed profile. UI components include `ui/PageFrame.astro`, `ui/BookReader.astro` and `ui/EditionHeading.astro`. The reader takes product labels and relationship data and supports header and reference slots.
- **Database.** List ordered SQL paths in the manifest’s `migrations`. When the manifest sets `prepare: true`, the plugin’s `prepare(transaction, config)` hook installs initial data in the same transaction. The runner includes SQL checksums in the reviewed profile and verifies the applied ledger at startup.
- **Document versions.** Require `publishingDocumentVersions` when an extension adapts version operations. The service assigns version numbers, checks the selected base before writing and indexes exact editions and history. The extension selects its base and supplies access policy, content validation and response projection. Pass the current transaction when a version write belongs to a larger workflow.

Use explicit replacements for alternatives that provide the same stable ID. For example, `"replace": { "service:publishingRecords": "alternate-records" }` delegates the records provider to the specified plugin. Declare operation and route replacements with the same prefix convention.

Review the desired profile, plugin lock and npm lock together. `trsd plugin list`, `inspect`, and `check` read metadata without starting services. `trsd plugin build` promotes a reviewed selection to the lock. Bundle the installed dependencies, lock and matching web output together, then use a rebuild and restart to activate changes.

## Package interfaces

- `/sdk`, `/runtime`, and `/profile` define and compose plugins. `/application` defines the product adapter used by the hosted application.
- `/contracts`, `/operations`, `/transport`, and `/mcp` compile catalogs and apply product policy to contracted operations.
- `/publishing`, `/publishing/release-service`, `/publishing/reader`, `/publishing/export`, and `/documents` implement exact editions, reviews, releases, public reads and export.
- `/postgres`, `/migrations`, `/idempotency`, `/digest`, `/artifacts`, and `/xml/snapshots` support shared transactional writes and artifact generation.
- `/astro`, `/client`, `/reader`, `/book-sections`, `/editions`, and `/theme.css` support the shared web and book interfaces.
