# TreeSeed for Platfolio

The TreeSeed Cordis integration provides the Knowledge catalog. This package
owns catalog routes, publisher grants, durable publication jobs, exact export
validation and retention in R2, and edition search in PostgreSQL. Platfolio
uses its generic marketplace catalog capability to admit, activate, discover
and route this package. A new TreeSeed installation uses the normal Platforms
recipe. [Hosted deployment](../../docs/platfolio.md)

Build against the released `@platfolio/plugin-sdk@1.0.0`. For a local
rehearsal before the SDK is published, install the exact packed SDK from the
matching Platfolio candidate into this package directory.

```sh
npm ci
npm install --prefix apps/platfolio --no-save --package-lock=false <platfolio-sdk.tgz>
npm run --prefix apps/platfolio test
npm pack ./apps/platfolio --pack-destination <artifact-directory>
```

The release workflow attests the exact npm tarball from TreeSeed's
`platfolio-integration-release.yml` workflow and the
`platfolio-integration-<version>` tag on TreeSeed main. Configure that signer in
Platfolio's generic catalog signer registry. Apply the reviewed installation
activation through Platfolio's workspace integration API.

Configure these settings under the `treeseed` integration namespace.

| Setting | Value |
| --- | --- |
| `database-url` | `platfolio:database`. Cordis supplies the hub PostgreSQL connection with the catalog's schema. |
| `r2-endpoint` | The HTTPS S3 API origin for the R2 account. |
| `r2-bucket` | The private Knowledge bucket for this environment. |
| `r2-access-key-id` and `r2-secret-access-key` | Object read and write credentials scoped to the Knowledge bucket. |

The deployment owns the bucket and credentials. Give the catalog its own
bucket and grant. The integration uses a release-specific object key and a
conditional create. It verifies the retained XML against the release descriptor
before recording the object pointer and searchable edition text together in
PostgreSQL. Withdrawal changes catalog availability. The catalog still retains
the exact object for its release record.

Use a separate schema and bucket for the private staging catalog. Public requests are
routed under `/api/v2/marketplace/catalogs/treeseed`. The hub's generic catalog
directory and read tools discover the enabled Knowledge catalog.

A TreeSeed profile can select `@fractalsynapse/treeseed/publishing/knowledge-exchange`
and supply a profile-owned `knowledgeExchangePolicy`. Declare `knowledgeExchange`
under the profile’s `required` services or inject it into an active catalog provider. The stock TreeSeed
provider is available at `@fractalsynapse/treeseed/publishing/knowledge-exchange/default-policy`
and uses the exact public collection and existing XML review services.
Configure its `sourceInstallationId` to match the publisher grant. Configure
the exchange plugin with `origin`, and with `teamId` and `outboundRepository`
when publishing. Place the grant in `TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER`.
A consuming profile can discover, review, pin, and import exact releases
without a publisher grant. The selected exchange policy authorizes group
operations and performs the import transaction. The hosted TreeSeed profile
selects the standalone operator command provider.
[Hosted Knowledge consumption](../../docs/platfolio.md#consume-an-exact-knowledge-release)

Configure TreeSeed’s storage and migration independently before switching an
existing hub. [TreeDX content storage](../../docs/treedx-content-storage.md)

## Move retained exports from TreeDX to R2

Run the backfill from a reviewed TreeSeed checkout with the integration
dependencies installed. Pass a private JSON settings file with
`installationId`, the exact provisioned catalog `schema`, its PostgreSQL
`databaseUrl`, an `r2` object with the four settings above, and
`treeDx: { "origin": "...", "token": "..." }` with read access to the
catalog's legacy repositories. Use a scoped PostgreSQL connection and keep the
settings file outside version control. This procedure applies to marketplace
copies. TreeSeed books and editions continue to use their existing repositories.

```sh
npm run --prefix apps/platfolio backfill:r2 -- /secure/catalog-backfill.json
```

The default run reads and verifies exports without changing catalog data.
At an approved cutover, pause catalog writes and reconciliation and take a
PostgreSQL snapshot. Then run the same command with `--apply`. It reads each
exact TreeDX commit, verifies the XML, creates or verifies the R2 object, and
switches the pointer and edition search rows in one PostgreSQL transaction.
It preserves the legacy pointer and covers withdrawn releases. A retry checks
objects already moved and continues with the remaining rows. The R2 integration
fails readiness while legacy pointers remain. Keep the database snapshot and
TreeDX copies through verification. Reverting to the old runtime after R2-only
publications requires retaining and reconciling those releases before switching.

## Combined backend rehearsal

Run `npm run --prefix apps/platfolio rehearse:r2` with disposable loopback
PostgreSQL, TreeDX, and S3-compatible services. Set `KNOWLEDGE_TEST_DATABASE`,
`KNOWLEDGE_TEST_R2`, `KNOWLEDGE_TEST_R2_BUCKET`, `KNOWLEDGE_TEST_R2_KEY`, and
`KNOWLEDGE_TEST_R2_SECRET`. Set `PLATFOLIO_KNOWLEDGE_TEST_TREEDX_ORIGIN` and
`PLATFOLIO_KNOWLEDGE_TEST_TREEDX_TOKEN` for the old catalog fixture.
`KNOWLEDGE_TEST_PACK` and `KNOWLEDGE_TEST_LEGACY_PACK` point to the standalone
entry files extracted from their respective tarballs. To run both packed
TreeSeed profiles against the R2-backed catalog as well, set
`KNOWLEDGE_TEST_TREESEED_ROUNDTRIP` to the fixture path described below.

Dispatch TreeSeed's Integration workflow on `staging` with the exact
`staging-commit` input to build a signed preview candidate. It uses the pinned
Platfolio SDK source, runs the integration tests, and uploads `candidate.json`
and `integration.tgz` as a short-lived Actions artifact. Review those files
from Platfolio's staging integration review queue. The preview candidate has
its own version and the workflow does not publish npm packages or deploy images.

The local assembled-hub rehearsal mounts the packed TreeSeed integration
through the normal reviewed Cordis lifecycle. `rehearsal/roundtrip.mts` verifies
the TreeSeed side against a hub with the integration active.
Place the fixture alongside an installation of the exact packed TreeSeed SDK
and supply its absolute path. Set the standard PostgreSQL connection variables
for a disposable server with empty `tree_source`, `tree_destination`, and
`tree_restore` databases. The fixture applies migrations and writes rehearsal data to them.
It serves the original bytes while both TreeSeed service contexts are closed,
then checks explicit withdrawal, provenance retention, and an exact archive
restore into a different TreeDX repository.

[Candidate verification record](rehearsal/evidence.md)
