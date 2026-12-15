# TreeSeed SDK

TreeSeed composes trusted product extensions inside one Cordis runtime. The npm package exports the SDK, runtime, contract loader, operation dispatcher, browser publishing client, Astro integration, reader renderer, and shared theme. It requires Node.js 24.

- `@fractalsynapse/treeseed/sdk` exports `definePlugin` and the manifest types.
- `@fractalsynapse/treeseed/profile` resolves and checks project profiles without importing plugin code.
- `@fractalsynapse/treeseed/contracts` takes a product's sitemap, OpenAPI and MCP files through a caller-supplied reader.
- `@fractalsynapse/treeseed/operations` validates the selected contract and dispatches operations under the product's authorization policy.
- `@fractalsynapse/treeseed/astro` registers the resolved profile's browser routes and writes its build digest.
- `@fractalsynapse/treeseed/publishing` and `/postgres` supply the default PostgreSQL publishing store and pool.
- `@fractalsynapse/treeseed/migrations` applies or verifies an installation’s ordered PostgreSQL migrations using a caller-supplied directory.
- `@fractalsynapse/treeseed/artifacts` provides retained artifact storage. `/digest` provides stable JSON digests for reviewed content and idempotency.
- `@fractalsynapse/treeseed/editions` resolves comparisons within an authorized edition set and preserves reviewed projection digests and Markdown download headers.
- `@fractalsynapse/treeseed/book-sections` parses, joins, and compares Markdown book sections.
- `@fractalsynapse/treeseed/client`, `/reader`, and `/theme.css` supply the public publishing client, Markdown renderer and design tokens.
- `@fractalsynapse/treeseed/ui/EditionHeading.astro` renders a book heading with a title, summary, and a slot for actions and citation details.

Run `trsd init` in a project to create an empty profile or `trsd init --bundle publishing` to select the installed package's PostgreSQL, identity, policy, records, presentation, and web plugins. The publishing bundle needs PostgreSQL and an OIDC provider configured for the deployment. Run its reviewed database migrations separately with `migratePublishing(pool)` from `@fractalsynapse/treeseed/publishing/migrate`. The TreeSeed repository includes wiring for PostgreSQL, Keycloak, and Mailpit.

Install plugin packages at exact versions with npm before selecting them with `trsd plugin add <package>@<version>`. Packages export their `package.json` and either `treeseed-plugin.json` or a named `treeseed-plugin-<name>.json` selected with `<package>@<version>#<name>`. A development package can be installed from a packed tarball, and a project can select a local `./manifest.json`. An SDK 1 manifest names the plugin, its relative module entry, its required and provided services, and any optional configuration schema, operation IDs, or browser routes. Its entry default-exports a plugin with a `mount` function. Register cleanup through the Cordis context supplied to that function.

Keep the desired profile, its plugin lock, and npm's lock under review together. For example, select the records adapter with `"replace": { "service:publishingRecords": "alternate-records" }`. Service, operation, and page selections are independent. TreeSeed's publishing bundle exposes `publishingPolicy` for authoring and release checks and `publishingPresentation` for the shell, navigation, editor, collection reader, and CSS. Package exports include `/publishing/presentation` for extending the defaults. A publishing policy adds checks to the authorized working-group and exact-edition flow.

An operation plugin lists its operation IDs in the manifest and returns those handlers from `operations(context, config)`. Use `"operation:getPublishedRelease": "alternate-reader"` in `replace` to choose a handler for an existing operation. The application's registry verifies its catalog and runs the replacement under the product's existing HTTP and MCP policy. An Astro product can pass its sitemap routes as the second argument to `profileIntegration` to validate chosen route IDs and patterns. Plugin edits change the desired profile. Run `trsd plugin build` to resolve it and update the deployable lock, and `trsd plugin check` to verify they agree. The Astro build and `trsd serve` read the same locked profile. A draft edit leaves the previous build bootable while its installed dependencies are in place. Promote a new deployment as an image or directory containing its own matching dependencies, lock, and web build. Both `trsd` and `treeseed` use these commands.
