# TreeSeed implementation and TeamSeed compatibility

Both repositories use staging commit `889526b` as the split baseline. The standalone Compose stack has its own Keycloak realm, PostgreSQL schema, CLI profile, and public catalog. The published TeamSeed 0.1.0 image pins `@fractalsynapse/treeseed@0.1.0-beta.10` and owns its governance extension, browser and gateway catalogs, data migrations, acceptance fixtures, and approved screenshots. The earlier compatibility stack is preserved at TreeSeed commit [`70d6d99`](https://github.com/fractalsynapse/treeseed/tree/70d6d993407c40adc8c6c6d744419c0c137e21d5). Use the TeamSeed repository for cooperative governance development and acceptance.

## Package a candidate

Run `npm run build:platform` and `npm pack ./packages/platform --ignore-scripts`. Inspect the file list and test the produced archive in a fresh consumer. Set `TREESEED_TEST_TARBALL` to its absolute path and run `node --test tests/publishing/packed-consumer.test.mts` to exercise the package entry points, provider and page replacement, the shared Astro edition heading, contract dispatch, and common launcher. The same test boots the packaged publishing web plugin with replacement adapters and replaces a real publishing operation and layout. It kills the CLI during candidate resolution, verifies the old lock and web build still boot, and checks that a subsequent build can acquire the writer lock. A promoted profile rejects a web build from a different lock.

## Delivery and releases

| Workflow | Trigger | Checks and delivery |
| --- | --- | --- |
| [Development](../.github/workflows/development.yml) | Feature branch pushes and PRs to `staging` | Source tests and build |
| [Integration](../.github/workflows/integration.yml) | Push to `staging` | Unit tests, build, and a live smoke test. Publish `ghcr.io/fractalsynapse/treeseed:staging`, then pull its digest on a fresh runner and repeat the smoke test. |
| [Production](../.github/workflows/production.yml) | Push or PR to `main` | Source tests, clean packed-package consumer, and full publishing audit against the built image |
| [Release](../.github/workflows/release.yml) | New version tag | Full checks, then publish the tested archive and image. Run the full derivative and publishing audits against a clean npm install and the GHCR image pulled by digest. |

TreeSeed delivers artifacts to GHCR and npm. After both artifacts pass verification, the release workflow attaches the verified GHCR digest to the existing version tag for Platfolio. See the [hosting guide](platfolio.md).

The `0.1.0-beta.10` release verified npm trusted publishing with owner `fractalsynapse`, repository `treeseed`, workflow `release.yml`, environment `production`, and direct `npm publish` permission. Keep the environment approval aligned with the maintainer’s release review. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) · [GHCR access](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Update the version in `packages/platform/package.json` and sync the root npm lock with `npm install --package-lock-only`. Review the package file list and both consumers' cutover evidence. After the reviewed commit is on `main`, push a new bare version tag matching the package version. Prereleases use the npm `next` tag and stable releases use `latest`. GHCR uses the exact version as its release tag. If release verification fails after either registry has accepted an artifact, rerun the failed jobs with the preserved artifacts. A retry accepts an existing npm version only when its integrity matches the tested archive.

The verify job waits up to 20 minutes for the version and integrity to appear in the package metadata used by npm install. If scanning or manual review takes longer, rerun the verify job when the version is installable. [npm publish-time scanning](https://blog.github.com/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/)

## Check each consumer

Run `npm test` and `npm run audit:publishing` in TreeSeed. The standalone audit boots a disposable stack, provisions Keycloak identities, creates a working group and two linked editions, and verifies the released collection through the browser, HTTP, MCP, and Markdown. A release review belongs to the publisher who created it and pins the exact editions and order for 30 minutes. Confirming it after a new draft still publishes the reviewed edition. Replaying confirmation keeps the same release ID, including after withdrawal. For TeamSeed use its [runtime migration procedure](https://github.com/fractalsynapse/teamseed/blob/main/docs/tree-seed-split.md) and keep the existing single-stack acceptance gate.

## Shared publishing and deployment candidates

The standalone publishing bundle and TeamSeed’s retained storage adapter both use the exact-edition comparison, review digest and Markdown download helpers from [the SDK](../packages/platform/README.md). TreeSeed owns standalone working-group roles, linked-book editing and ordered collection releases. TeamSeed’s extension keeps its existing workspace grants, governance review, adoption rules and storage schema. The TeamSeed exact public edition uses the same profile route resolution as other extensions and retains its existing catalog ID and URL.

Review installed package versions and the desired profile in a fresh candidate directory. Build the lock there, build any Astro output against that lock, and verify the assembled image before promotion. Keep the prior image available. The profile writer releases its lock when a process exits and replaces the profile and lock files atomically. Each image carries one lock, matching web output where applicable, and the installed dependencies used to resolve it.

Deployments using a publishing profile from `0.1.0-beta.10` should add the policy and presentation plugin selections at the new exact version when updating the built-in publishing manifests. A new `trsd init --bundle publishing` profile shows the complete base bundle. Review any replacements before rebuilding an existing profile.

Publish the reviewed `0.1.0-beta.11` archive through TreeSeed release CI before merging the matching TeamSeed pin. Confirm the npm integrity from a clean install and the GHCR digest from the release metadata. Use TeamSeed’s candidate evidence to review the image and release. Platfolio stage and production hosting stay on hold until the maintainer approves the cutover.
