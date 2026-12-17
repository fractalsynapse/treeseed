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

Install plugin packages with npm and use the package name or exported subpath as `name`. Relative module paths resolve from the YAML file that inserts them. A product that brings its own complete catalogs and presentation can disable the inherited `publication-site` entry and insert its own product plugin. A derivative can explicitly select one provider for a shared capability with `replace: { "service:publishingWorkingGroups": alternate-groups }`. Routes and operations use the same convention with `route:` and `operation:` keys.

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
- `/identity`, `/identity/browser`, `/identity/session-tokens`, and `/identity/accounts` cover OIDC, browser sessions, and the Keycloak account adapter. The standalone app links to the realm’s Account Console.
- `/contracts` and `/operations` compile catalogs and dispatch contracted operations. `/web/gateway`, `/transport`, and `/mcp` expose the respective gateway contracts. The matching `/web/gateway-plugin`, `/api/gateway-plugin`, and `/mcp/gateway-plugin` modules expose the default Cordis providers.
- `/publishing`, `/publishing/release-service`, `/publishing/reader`, `/publishing/export`, and `/documents` implement exact editions, reviews, releases, public reads and export.
- `/working-groups`, `/publishing/books`, `/publishing/collections`, and `/publishing/export-storage` expose the service contracts and providers for those capabilities.
- `/postgres`, `/migrations`, `/idempotency`, `/digest`, `/artifacts`, and `/xml/snapshots` support shared transactional writes and artifact generation.
- `/astro`, `/client`, `/reader`, `/book-sections`, `/editions`, and `/theme.css` support the shared web and book interfaces.
