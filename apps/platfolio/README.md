# TreeSeed Knowledge for Platfolio

This package is published by the TreeSeed project. Platfolio admits the exact
attested npm artifact as an installation-level Cordis integration. It uses the
approved Knowledge contribution from Platfolio contract revision
`2ea99754e31152918cde3a7a6af9e96b9cf51063`. The plugin validates TreeSeed’s
exact public collection XML format and produces the ordered Markdown edition
projection. Platfolio owns the API, authentication, catalog, job receipts,
and private TreeDX repositories.

The integration is the hub for Knowledge inventories and distribution.
TreeSeed produces the exports, publishes exact releases through the hub,
and uses its own review and restore services when a downstream installation
imports them. TreeSeed hosting uses the standalone Platforms recipe.
[Hosted deployment](../../docs/platfolio.md)

Build against the released `@platfolio/plugin-sdk@1.0.0`. For a local
rehearsal before the SDK is published, install the exact packed SDK from the
matching Platfolio candidate into this package directory.

```sh
npm ci
npm install --prefix apps/platfolio --no-save --package-lock=false <platfolio-sdk.tgz>
npm run --prefix apps/platfolio test
npm pack ./apps/platfolio --pack-destination <artifact-directory>
```

The release workflow verifies the candidate source on TreeSeed main,
packs the tested bundle, then attests its exact npm tarball. Platfolio’s
provenance policy pins the TreeSeed repository, workflow, and version tag.
Admission and activation use Platfolio’s existing integration review and plan
application operations. Configure the hub’s private TreeDX origin and grant
through `PLATFOLIO_KNOWLEDGE_TREEDX_ORIGIN` and
`PLATFOLIO_KNOWLEDGE_TREEDX_TOKEN`.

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

Platfolio’s `apps/api/test/knowledge-marketplace.test.ts` exercises the approved
catalog, exact downloads, MCP and withdrawal when run with its packed
integration, PostgreSQL, and private TreeDX fixtures. It can also invoke
`rehearsal/roundtrip.mts` through `PLATFOLIO_KNOWLEDGE_TEST_TREESEED_ROUNDTRIP`.
Place the fixture alongside an installation of the exact packed TreeSeed SDK
and supply its absolute path. Set the standard PostgreSQL connection variables
for a disposable server with empty `tree_source`, `tree_destination`, and
`tree_restore` databases. The fixture applies migrations and writes rehearsal data to them.
It serves the original bytes while both TreeSeed service contexts are closed,
then checks explicit withdrawal, provenance retention, and an exact archive
restore into a different TreeDX repository.

[Candidate verification record](rehearsal/evidence.md)
