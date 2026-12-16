# TreeSeed implementation and TeamSeed compatibility

Both repositories use staging commit `889526b` as the split baseline. Both products start from the same TreeSeed publishing schema and own separate databases, identity realms and artifact storage. The packaged `trsd` launcher assembles the Cordis profile for both products. The published TeamSeed 0.1.0 image pins `@fractalsynapse/treeseed@0.1.0-beta.10` and owns its governance extension, its approved catalogs, governance schema, acceptance fixtures and screenshots. The earlier compatibility stack is preserved at TreeSeed commit [`70d6d99`](https://github.com/fractalsynapse/treeseed/tree/70d6d993407c40adc8c6c6d744419c0c137e21d5). Use the TeamSeed repository for cooperative governance development and acceptance.

## Package a candidate

Run `npm run build:platform` and `npm pack ./packages/platform --ignore-scripts`. Inspect the file list and test the produced archive in a fresh consumer. Set `TREESEED_TEST_TARBALL` to its absolute path and run `node --test tests/publishing/packed-consumer.test.mts` to exercise the package entry points, provider and page replacement, the shared Astro edition heading, contract dispatch, and common launcher. The same test boots the packaged publishing web plugin with replacement adapters and replaces a real publishing operation and layout. It kills the CLI during candidate resolution, verifies the old lock and web build still boot, and checks that a subsequent build can acquire the writer lock. A promoted profile rejects a web build from a different lock.

## Local release artifacts

| Artifact | Digest |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.12` archive | `sha512-CI8pMWY6iwntjWtmUnxhhFrnwEBiBa6tOaQhw0N0dJMV/ucUa4lDmQZxeenMpIxFntDIpumXIgmTCRYtrYudtw==` |
| TreeSeed local image | `sha256:0f17e22566a0e34f4c4b88ece17b95e214b4e86942278c1c02c2ec95c059f37b` |
| TreeSeed profile | `aae759f1b6c785d565c53c048a5792fe9fd39a5a98fcb408553b7fe06f70e5ab` |
| TeamSeed local image | `sha256:e24c67dc138ab445e10ebef8994c2a4132202f71ada9873062c98c9ecac91007` |
| TeamSeed profile | `0dbf1093d0797931caf39ddc4f5c5ea631bb8ec8e4e0d2e43a4fb5f72706b26f` |

The two local candidate images contain the same 122 packaged files and their web stamps match the selected profiles. The TreeSeed profile applies `publishing-database/001_publishing.sql`. The TeamSeed profile applies that same migration, followed by `teamseed-installation/001_teamseed.sql`. The image digests identify the disposable rehearsal images. CI will record the registry image digests after release approval.

The independent consumer installed this archive, exercised provider and page selection, invoked a contributed CLI command, and verified that HTTP and MCP returned the same replacement operation result. The standalone image passed the publishing audit with fresh PostgreSQL and Keycloak databases.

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

Require `publishingDataAccess` for workspace storage, publishing reads, XML snapshot storage, archive persistence, and idempotent writes. It exposes the profile’s selected version and release providers. Its named read projections let a product join governance records to shared publishing data in one PostgreSQL statement. Use the service’s methods for shared writes and pass the operation’s current transaction.


TreeSeed owns the HTTP and MCP gateways, Astro host and build, CLI commands, shared migration runner, books and editions, and the release lifecycle. A TeamSeed publication renders one governance record. A standalone collection release renders an ordered list of exact editions. Both go through the same publishing release service. TeamSeed supplies catalog bindings, scoped authority, effective-date and adoption policy, cooperative templates, and governance pages and actions.

The default bundle starts with a fresh PostgreSQL database. Apply the same locked bundle in TeamSeed, followed by its contributed governance baseline. Use `trsd build`, `trsd migrate`, and `trsd serve` from the reviewed image and lock.

Review installed package versions and the desired profile in a fresh candidate directory. Build the lock there, build any Astro output against that lock, and verify the assembled image before promotion. Keep the prior image available. The profile writer releases its lock when a process exits and replaces the profile and lock files atomically. Each image carries one lock, matching web output where applicable, and the installed dependencies used to resolve it.

Deployments using a publishing profile from `0.1.0-beta.10` should add the policy and presentation plugin selections at the new exact version when updating the built-in publishing manifests. A new `trsd init --bundle publishing` profile shows the complete base bundle. Review any replacements before rebuilding an existing profile.

Publish the reviewed `0.1.0-beta.12` archive through TreeSeed release CI before merging the matching TeamSeed pin. Confirm the npm integrity from a clean install and the GHCR digest from the release metadata. Use TeamSeed’s candidate evidence to review the image and release. Platfolio stage and production hosting stay on hold until the maintainer approves the cutover.
