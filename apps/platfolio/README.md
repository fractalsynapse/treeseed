# TreeSeed for Platfolio

The TreeSeed Cordis integration provides the Knowledge catalog. This package
owns catalog routes, publisher grants, durable publication jobs, exact export
validation and retention, and search over verified TreeDX releases. Platfolio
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

The integration settings under namespace `treeseed` are `database-url`,
`treedx-origin`, and `treedx-token` for the private Knowledge tenant. In
Platfolio, set `database-url` to `platfolio:database`. Cordis supplies a
connection to the hub's PostgreSQL with a schema for this catalog. TreeSeed
owns the catalog's migrations, and TreeDX stores and indexes the exact exports.
The private staging catalog uses its own schema. Public requests are routed under
`/api/v2/marketplace/catalogs/treeseed`. The hub's generic catalog directory
and read tools discover the enabled Knowledge catalog.

A TreeSeed profile can select `@fractalsynapse/treeseed/publishing/knowledge-exchange`
and supply a profile-owned `knowledgeExchangePolicy`. Declare `knowledgeExchange`
under the profile’s `required` services or inject it into an active catalog provider. The stock TreeSeed
provider is available at `@fractalsynapse/treeseed/publishing/knowledge-exchange/default-policy`
and uses the exact public collection and existing XML review services.
Configure its `sourceInstallationId` to match the publisher grant. Configure
the exchange plugin with `origin`, and with `teamId` and `outboundRepository`
when publishing. Place the grant in `TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER`.
A consuming profile can resolve and connect exact releases without a
publisher grant. The profile controls which authorized operations use
`knowledgeExchange`.

Configure TreeSeed’s storage and migration independently before switching an
existing hub. [TreeDX content storage](../../docs/treedx-content-storage.md)

## Combined backend rehearsal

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
