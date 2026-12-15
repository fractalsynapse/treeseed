# TreeSeed implementation and TeamSeed compatibility

Both repositories use staging commit `889526b` as the split baseline. The standalone Compose stack has its own Keycloak realm, PostgreSQL schema, CLI profile, and public catalog. TeamSeed pins the published `@fractalsynapse/treeseed@0.1.0-beta.9` and owns its governance extension, browser and gateway catalogs, data migrations, acceptance fixtures, and approved screenshots. The earlier compatibility stack is preserved at TreeSeed commit [`70d6d99`](https://github.com/fractalsynapse/treeseed/tree/70d6d993407c40adc8c6c6d744419c0c137e21d5). Use the TeamSeed repository for cooperative governance development and acceptance.

## Package a candidate

Run `npm run build:platform` and `npm pack ./packages/platform --ignore-scripts`. Inspect the file list and test the produced archive in a fresh consumer. Set `TREESEED_TEST_TARBALL` to its absolute path and run `node --test tests/publishing/packed-consumer.test.mts` to exercise the package entry points, provider and page replacement, the shared Astro edition heading, contract dispatch, and common launcher. The same test boots the packaged publishing web plugin with replacement adapters and verifies that an unpromoted profile edit leaves the previous build bootable. A promoted profile rejects a web build from a different lock.

## Delivery and releases

| Workflow | Trigger | Checks and delivery |
| --- | --- | --- |
| [Development](../.github/workflows/development.yml) | Feature branch pushes and PRs to `staging` | Source tests and build |
| [Integration](../.github/workflows/integration.yml) | Push to `staging` | Unit tests, build, and a live smoke test. Publish `ghcr.io/fractalsynapse/treeseed:staging`, then pull its digest on a fresh runner and repeat the smoke test. |
| [Production](../.github/workflows/production.yml) | Push or PR to `main` | Source tests, clean packed-package consumer, and full publishing audit against the built image |
| [Release](../.github/workflows/release.yml) | New version tag | Full checks, then publish the tested archive and image. Run the full derivative and publishing audits against a clean npm install and the GHCR image pulled by digest. |

TreeSeed delivers artifacts to GHCR and npm. After both artifacts pass verification, the release workflow attaches the verified GHCR digest to the existing version tag for Platfolio. See the [hosting guide](platfolio.md).

The initial public package is already available. After `release.yml` reaches GitHub, configure the npm trusted publisher on `@fractalsynapse/treeseed` with owner `fractalsynapse`, repository `treeseed`, workflow `release.yml`, environment `production`, and direct `npm publish` permission. Configure `production` environment approvals to match the maintainer's release review. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) · [GHCR access](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Update the version in `packages/platform/package.json` and sync the root npm lock with `npm install --package-lock-only`. Review the package file list and both consumers' cutover evidence. After the reviewed commit is on `main`, push a new bare version tag matching the package version. Prereleases use the npm `next` tag and stable releases use `latest`. GHCR uses the exact version as its release tag. If release verification fails after either registry has accepted an artifact, rerun the failed jobs with the preserved artifacts. A retry accepts an existing npm version only when its integrity matches the tested archive.

The verify job waits up to 20 minutes for the version and integrity to appear in the package metadata used by npm install. If scanning or manual review takes longer, rerun the verify job when the version is installable. [npm publish-time scanning](https://blog.github.com/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/)

## Check each consumer

Run `npm test` and `npm run audit:publishing` in TreeSeed. The standalone audit boots a disposable stack, provisions Keycloak identities, creates a working group and two linked editions, and verifies the released collection through the browser, HTTP, MCP, and Markdown. A release review belongs to the publisher who created it and pins the exact editions and order for 30 minutes. Confirming it after a new draft still publishes the reviewed edition. Replaying confirmation keeps the same release ID, including after withdrawal. For TeamSeed use its [runtime migration procedure](https://github.com/fractalsynapse/teamseed/blob/main/docs/tree-seed-split.md) and keep the existing single-stack acceptance gate.

The public `0.1.0-beta.8` archive matches the reviewed candidate. Its SHA-512 digest is `23f94389df532186b31205ee59a94ac8b9feb1ce757bb24f025a298cab28fa9b9146e5f7660080c016d36263905a529b5a8e18c0b0fd88a4af0afd7327d262d6`.
