# TreeSeed publishing core and TeamSeed extension

Both repositories use staging commit `889526b` as the split baseline. The SDK 3 profile candidate uses the same TreeSeed migration history as SDK 2. Each installation owns its database, identity realm, and artifact storage. The same `trsd` runs both products. TreeSeed ships the complete `publication` profile. TeamSeed’s `cooperative` profile extends it and supplies its governance services, catalogs, presentation, and migrations through Cordis.

## Local SDK 3 profile rehearsal

The two [YAML profiles](architecture.md#assembly-and-delivery) preserve the ordered plugin, route, operation, command, and SQL selections from the previous locks. The SDK 3 candidate is `@fractalsynapse/treeseed@0.1.0-beta.18`. The local archive passed the independent packed consumer and TreeSeed’s full publishing audit. The 162 shipped SDK files under `dist` match in both images.

| Local artifact | Verified identity |
| --- | --- |
| npm archive | `sha512-lR1K+gShVOrrK5H/MuGNO/Mh6BCGE1iK34HBIooPJHiCrGFLX8P381GDdnVq9wLzgvqXhsHPFyeyWxyfvfVjqw==` |
| TreeSeed image | `sha256:d84e0eef58f3b9fb3239f06c74a958840fdaf3332bb37d2d0855b6606de97d1e` |
| Publication profile | `2a9739a929dbbcaf7ec524d7328aeace34f7dbcdd981a4f95e41f8326c6b05a6` |

Publication through tagged CI and the downstream npm pin follow maintainer approval. Live Platfolio deployment remains on hold.

## Package a candidate

Run `npm run build:platform` and `npm pack ./packages/sdk --ignore-scripts`. Inspect the file list and test the produced archive in a fresh consumer. Set `TREESEED_TEST_TARBALL` to its absolute path and run `node --test tests/publishing/packed-consumer.test.mts` to exercise the package entry points, provider and page replacement, the shared Astro edition heading, contract dispatch, and common launcher. The test uses the packaged Astro and HTTP gateway. It also verifies named profiles and YAML edits, rejects SDK 2, changes a transitive input, and interrupts profile resolution while the CLI holds the writer lock. The last reviewed lock survives an interrupted update. A promoted profile rejects a web build from a different lock.

## Local beta.16 gateway composition

TreeSeed Runtime composes the Web, API, and MCP Cordis providers. TeamSeed inherits the same providers. Both images contain the 183 reviewed SDK files and matching web build stamps. TeamSeed’s 99 browser assets match beta.15 byte for byte. The approved browser, HTTP, and MCP catalogs match `889526b`. Both migration baselines retain their beta.15 checksums.

| Artifact | Local verification |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.16` | `sha512-pLc7JMv2mJ9aH1EBzXUv3FRywJo/nBY1wrYMxSsf0cJmdSkWrYB7lvQZ2OrIDo2gn6uM9Id3ht0HVCxbyO7k0g==` |
| `treeseed-local:gateway-composition` | `sha256:129d6b2b50c0fde58967fa913ba165efb08ff519cf90c4fec62274f88f67cf4e` |
| `publication` profile | `0bacc03f5f8b06a0c932087b31f9bc9b25aefca6c1515e3372421f5cea9b4db8` |
| `teamseed-local:gateway-composition` | `sha256:a7e4c3fe23b04b4e429245f748c23eebbeb5b7fc0e0604e83c72be6daf3cadaa` |
| `cooperative` profile | `075d2b348f947894ec821db4e2c63394480c766d50eb13148ebeca22f093f06c` |

Both source suites passed. The independent packed consumer served a request through an independently selected API gateway and rejected an application profile missing its MCP gateway. The full standalone publishing audit passed. npm and GHCR publication and live Platfolio deployment remain on hold.

## Earlier SDK 2 beta.15 rehearsal

Both images contain the same 174 files from the reviewed TreeSeed archive. Each Astro build stamp matches the selected profile lock. The shared baseline owns browser session storage. TeamSeed plugins declare their Cordis dependencies and pass publishing contracts separately from their PostgreSQL transactions.

| Artifact | Local verification |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.15` | `sha512-GLaus6UUAOsdeOeKecLQWdJOkj5qnKywzpJCF9KglbEws6VquHIxBQ2hVBRm5eUOSySeVMtu6Cprr6yjEruDUg==` |
| `treeseed-local:session-services` | `sha256:d8e8bbf04140d115ded9063d3bda73e9185c8a4d333309665432439d9ff09dae` |
| `publication` profile | `de4417ae147f95b0805a8e8cb84a849158d80022cf696c7a9a2d4ae9e85a3383` |
| `teamseed-local:session-services` | `sha256:2c91d6476576cfdcb61f3a7a56502c93746f063aba409ccec47e16be53e2a287` |
| `cooperative` profile | `2e017a6ad05f6d096e56e4df8eb32c85b9845b56ed09d149baa7ce2bc8524c73` |

The source suites, clean packed consumer, and disposable TreeSeed publishing audit passed. TeamSeed’s sitemap, OpenAPI and MCP files match `889526b` byte for byte. The reviewed candidate uses fresh databases. Release and live Platfolio deployment remain on hold.

## Earlier SDK 2 beta.14 rehearsal

Both images contain the same 171 files from the reviewed TreeSeed archive. Each image’s Astro stamp matches its own profile lock.

| Artifact | Local verification |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.14` | `sha512-sR8uDyZWCdSz5b1aWET3t36TIT1I824CF/GWd3LWM7VmgigpCM+tX5efZeiJNaSjl/07R3piolRHuxvOeXOxMw==` |
| `treeseed-local:ownership-final` | `sha256:77bccf88f47412b341c82b5834a1d4fe462977f98ad3ad770b9cc610313d6ffd` |
| `publication` profile | `46bf98ecc1c95167c719105dcbe513b21cb8c7e367a922a1b658e5ad9096e999` |
| `teamseed-local:ownership-final` | `sha256:aafe4b45651e1a4a7ae96d87e5f5e1d8c03c69d3a3863b72ef9f4252669de3bd` |
| `cooperative` profile | `ea4a1ff867d12f16e9c20c12294d0eb912bc116d20f40fcc2f82e09941e75ec4` |

The clean packed consumer exercised direct CLI commands and independent working-group and collection provider selection. The standalone publishing audit passed from a fresh database. Both source suites passed and the TeamSeed sitemap, OpenAPI and MCP catalogs match `889526b` byte for byte. npm, GHCR and Platfolio await their release and deployment approvals.

## Earlier SDK 2 beta.13 rehearsal

| Artifact | Verified value |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.13` | `sha512-f9yku2ZeLuuYpu5qA5FO9tx2/JTghCOUmxiqE5QqR589VnIiWiRzrTpAvZ+KbbyZI6kkXylvb9DeOB9gfpK/XA==` |
| `treeseed-local:sdk2-final` | `sha256:1ce28fc810d08a2550c64255a7308464477b807d6eb2b1129c7b496f171380a0` |
| TreeSeed profile digest | `9860e3b079e1849e9f75a68178e00361f6ea891356b74964d9f6b94ad00b3dc1` |
| `teamseed-local:sdk2-verified` | `sha256:9ee12d90c367c57db8e29fa8f2e86d105eb1fbfba054f00f188cb7520cc25972` |
| TeamSeed profile digest | `8bf33bccc0bde8e6e4f2951075b33a83582dba787bb101ed8fa831f3ec8dcfca` |

The 162 files in the packed SDK match both local images byte for byte. Both image stamps match the selected profile locks. TeamSeed’s production lock uses an exact registry version and integrity. The local image seeded npm’s cache from the candidate archive to verify the same lock before publication.

## Published beta.12 and its local rehearsal

| Artifact | Digest |
| --- | --- |
| `@fractalsynapse/treeseed@0.1.0-beta.12` archive | `sha512-CI8pMWY6iwntjWtmUnxhhFrnwEBiBa6tOaQhw0N0dJMV/ucUa4lDmQZxeenMpIxFntDIpumXIgmTCRYtrYudtw==` |
| TreeSeed local image | `sha256:0f17e22566a0e34f4c4b88ece17b95e214b4e86942278c1c02c2ec95c059f37b` |
| TreeSeed profile | `aae759f1b6c785d565c53c048a5792fe9fd39a5a98fcb408553b7fe06f70e5ab` |
| TeamSeed local image | `sha256:e24c67dc138ab445e10ebef8994c2a4132202f71ada9873062c98c9ecac91007` |
| TeamSeed profile | `0dbf1093d0797931caf39ddc4f5c5ea631bb8ec8e4e0d2e43a4fb5f72706b26f` |

The two earlier local images contain the 122 files in the published archive and their web stamps match the selected profiles. The TreeSeed profile applies `publishing-database/001_publishing.sql`. The TeamSeed profile applies that same migration, followed by `teamseed-installation/001_teamseed.sql`. Tagged CI published the package and the GHCR image. [Release run](https://github.com/fractalsynapse/treeseed/actions/runs/49880100699)

The independent consumer installed this archive, exercised provider and page selection, invoked a contributed CLI command, and verified that HTTP and MCP returned the same replacement operation result. The standalone image passed the publishing audit with fresh PostgreSQL and Keycloak databases.

## Restored gateway and package layout

The [architecture audit](architecture.md) records the split baseline and the current ownership of each gateway, catalog, and domain package. The artifact and results below record an earlier local candidate before the SDK 2 profile and schema changes.

| Local rehearsal artifact | Digest |
| --- | --- |
| Packed SDK | `sha512-5rrA+b2wj0rKj/jHGPPhKQ54PN7CQQ11ELQ3MC2a7k9/nhltsPyIZoC7XJvjAanesPdcwKPIeJs7fYQF0rIhLA==` |
| TreeSeed image | `sha256:b65c2887f46d4eba7423cb583dca6bd5b6dcddb53dc10b4cff320960c5aa017e` |
| TreeSeed profile | `1b12db148390752b305549ae48cab0961f7e3b8c5986cb61806dcec2ce2bf573` |
| TeamSeed image | `sha256:70cef0b99a13a57adcd956848e95a4baa6c82bdd1acbcde7a0362793fcb1d7a8` |
| TeamSeed profile | `328ee4b492ff1397c5b4e83cde0ea8cd468f0fa340c12979c4e177ea3a756c5a` |

Both images contain the 145 reviewed SDK files and matching web profile stamps. The packaged consumer verified both CLI names, the gateway catalog paths, and shared operation dispatch. The standalone image passed fresh sign-in, linked editions, exact browser, HTTP and MCP reads, Markdown export, and withdrawal.

The TeamSeed rehearsal passed 30 HTTP and MCP checks, 106 browser cases, and 43 package integration tests. Supplier onboarding passed adoption, exact publication, and withdrawal. Historical knowledge passed founder import, recovery, and test-copy restore. The companion website passed its XML and browser audit. All ten paired desktop and mobile captures matched the pre-split reference at zero pixel tolerance. TeamSeed's approved catalogs matched the pre-split revision byte for byte.

## Delivery and releases

| Workflow | Trigger | Checks and delivery |
| --- | --- | --- |
| [Development](../.github/workflows/development.yml) | Feature branch pushes and PRs to `staging` | Source tests and build |
| [Integration](../.github/workflows/integration.yml) | Push to `staging` | Unit tests, build, and a live smoke test. Publish `ghcr.io/fractalsynapse/treeseed:staging`, then pull its digest on a fresh runner and repeat the smoke test. |
| [Production](../.github/workflows/production.yml) | Push or PR to `main` | Source tests, clean packed-package consumer, and full publishing audit against the built image |
| [Release](../.github/workflows/release.yml) | New version tag | Full checks, then publish the tested archive and image. Run the full derivative and publishing audits against a clean npm install and the GHCR image pulled by digest. |

TreeSeed delivers artifacts to GHCR and npm. After both artifacts pass verification, the release workflow attaches the verified GHCR digest to the existing version tag for Platfolio. See the [hosting guide](platfolio.md).

The `0.1.0-beta.10` release verified npm trusted publishing with owner `fractalsynapse`, repository `treeseed`, workflow `release.yml`, environment `production`, and direct `npm publish` permission. Keep the environment approval aligned with the maintainer’s release review. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) · [GHCR access](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

Update the version in `packages/sdk/package.json` and sync the root npm lock with `npm install --package-lock-only`. Review the package file list and both consumers' cutover evidence. After the reviewed commit is on `main`, push a new bare version tag matching the package version. Prereleases use the npm `next` tag and stable releases use `latest`. GHCR uses the exact version as its release tag. If release verification fails after either registry has accepted an artifact, rerun the failed jobs with the preserved artifacts. A retry accepts an existing npm version only when its integrity matches the tested archive.

The verify job waits up to 20 minutes for npm metadata and the download to agree with the tested archive. If scanning or manual review takes longer, rerun the verify job when the version is installable. [npm publish-time scanning](https://blog.github.com/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/)

## Check each consumer

Run `npm test` and `npm run audit:publishing` in TreeSeed. The standalone audit boots a disposable stack, provisions Keycloak identities, creates a working group and two linked editions, and verifies the released collection through the browser, HTTP, MCP, and Markdown. A release review belongs to the publisher who created it and pins the exact editions and order for 30 minutes. Confirming it after a new draft still publishes the reviewed edition. Replaying confirmation keeps the same release ID, including after withdrawal. For TeamSeed use its [runtime migration procedure](https://github.com/fractalsynapse/teamseed/blob/main/docs/tree-seed-split.md) and keep the existing single-stack acceptance gate.

## Shared publishing and deployment candidates

Require `publishingDataAccess` for workspace storage, publishing reads, XML snapshot storage, archive persistence, and idempotent writes. It exposes the profile’s selected version and release providers. Its named read projections let a product join governance records to shared publishing data in one PostgreSQL statement. Use the service’s methods for shared writes and pass the operation’s current transaction.


TreeSeed owns the HTTP and MCP gateways, Astro host and build, CLI commands, shared migration runner, books and editions, and the release lifecycle. A TeamSeed publication renders one governance record. A standalone collection release renders an ordered list of exact editions. Both go through the same publishing release service. TeamSeed supplies catalog bindings, scoped authority, effective-date and adoption policy, cooperative templates, and governance pages and actions.

The publication profile starts with a fresh PostgreSQL database. The cooperative profile applies the same TreeSeed baseline, followed by its contributed governance baseline. `trsd serve` applies the locked profile’s migrations at startup. `trsd migrate` can apply them independently when a deployment needs a separate migration step.

Review installed package versions and the desired profile in a fresh candidate directory. Build the lock there, build any Astro output against that lock, and verify the assembled image before promotion. Keep the prior image available. The profile writer releases its lock when a process exits and replaces the profile and lock files atomically. Each image carries one lock, matching web output where applicable, and the installed dependencies used to resolve it.

Run `trsd init` to generate a new deployment profile that extends `publication`. Derivatives select their product catalogs and presentation in the profile’s `product` contribution. Review any service replacements before building a deployment.

For the next promotion, confirm the reviewed package's npm integrity from a clean install and its GHCR digest from the release metadata before merging the matching TeamSeed pin. Use TeamSeed’s candidate evidence to review the image and release. Platfolio stage and production hosting stay on hold until the maintainer approves the cutover.
