# Backend candidate evidence

## Plugin-owned catalog candidate

- TreeSeed owns the Knowledge catalog in [TreeSeed #51](https://github.com/fractalsynapse/treeseed/pull/51). [Platfolio #675](https://github.com/fractalsynapse/platfolio/pull/675) supplies the generic catalog lifecycle. [Platfolio #673](https://github.com/fractalsynapse/platfolio/pull/673) removed the earlier host-owned implementation before it reached preview.
- The disposable assembled hub mounted the exact packed plugin through its reviewed Cordis activation. The catalog appeared as Knowledge. Two TreeSeed SDK installations exercised publication, search, exact downloads, MCP reads, pinned connections, editable import, withdrawal, and historical restore. The catalog had its own PostgreSQL database and retained exact content in TreeDX.
- TreeSeed SDK `0.1.0-beta.37` SHA-256 is `8b1ad72024a0d2f7088b2b357a08c6aeadf443e03c59b474f9681c678142025f`. The packed `@platfolio/treeseed@1.0.0` SHA-256 is `e2493d6757069f9e1e3fde0a17dae2f5c1c48239d68aa7584718329edd2401d3`.
- Preview deployment, hosted admission, publication, and live cutovers remain held.

## Earlier rehearsals

The December 22–23, 2026 rehearsals used Platfolio staging `6d13e3eb`,
TreeSeed staging `98e8b61`, and TeamSeed staging `a8ab169`.
The approved Platfolio catalogs match exact revision
`2ea99754e31152918cde3a7a6af9e96b9cf51063`.

| Artifact | Exact identity |
| --- | --- |
| TreeSeed SDK candidate, version used for local rehearsal | `0.1.0-beta.34`, TreeSeed `6611c86`, SHA-256 `c4b9e6309d0758d3333127f63bdb55726612561c74fe0b9b67f11bca068af327` |
| Platfolio public SDK candidate | `@platfolio/plugin-sdk@1.0.0`, Platfolio `41a7211a`, SHA-256 `96ed225e1b70dad3100bc21b0f86f3c38506ceff11179f256b5ca2a7c0466535` |
| Packed TreeSeed integration | `@platfolio/treeseed@1.0.0`, SHA-256 `b2303a46a859f16043d8986c278533c082aec57f4173f3aa249245d4a8264e6b` |
| Published Server baseline | `@platfolio/server@0.13.16`, contribution digest `sha256:317be09b5ec6eb567d15e17bb114df284ed8cc5421aad74488d27eec7b4da804` |
| Platfolio host Server contract | `sha256:0f2b8dd7db72060bb5aedda1bec1045042905f7348fd04e628f7f0ec0712d291` |
| TreeDX | `@treeseed/treedx@0.3.0-rc.18`, Linux amd64 image `sha256:f82c355ea03b7d542b391f019bf87dce422ccb1cb68808a64849d9aeb6316d93` |

## Local acceptance

- Platfolio `pnpm run verify` passed on the assembled backend at `96776b04`
  with 982 passes and 39 environment-gated skips. The release preparation
  changes passed `pnpm run check`, `pnpm run lock:check`, the approved contract
  check, and the packed consumer smoke test. `pnpm run runner:check` passed
  all 44 checks at `41a7211a`.
- The assembled Platfolio hub admitted the packed TreeSeed adapter through a
  reviewed Cordis pin and served records through the approved HTTP and MCP
  operations. The disposable PostgreSQL and TreeDX services verified publication
  receipts, exact bytes, and search. Two separate TreeSeed databases used the
  packed SDK to publish A, connect and import it, publish B while retaining the
  exact A pin, and withdraw A. The destination retained the citation and the
  source-to-local edition mapping. The source then exported a Historical
  knowledge archive. A third installation restored the exact edition and release
  identifiers and checksums and retained export bytes to a different private
  TreeDX repository. PostgreSQL recorded that destination's repository ID for
  both edition and release locators.
- The real Cordis driver mounted Server and Knowledge in both orders. It
  exercised Server 0.13.15 and 0.13.16 upgrades and rollback and used a second
  local Knowledge artifact for the Knowledge upgrade and rollback. Disabling
  either integration preserved the other revision and started work. The
  production-pinned GitHub CLI verified the published Server 0.13.16 attestation.
- TreeSeed `npm test` passed 32 unit checks. The standalone `npm run audit:publishing`
  passed at `686db8a` with the refreshed publication lock, covering publishing,
  withdrawal, export, backup, recovery, and test-copy restore. The packed TreeDX providers staged,
  verified, and cut over retained editions and release payloads, retained
  portable export bytes, replayed a rolled-back write, and verified reverse
  transfer.
- The clean TeamSeed build installed the exact packed SDK and passed the
  contract, extension, unit, and visual-gate checks after regenerating the
  cooperative lock. The refresh changed the lock digest. A profile layered on the
  real cooperative catalog selected the TreeDX providers and a TeamSeed-owned
  exchange policy. It cut over a retained governing edition and read the
  original pin through TeamSeed’s backend. The exchange service denied a
  foreign group before attempting a marketplace request.
- At TeamSeed `62d0da5`, the live `treeseed-split-adoption` audit passed with
  the edition, release, and export providers selected. The audit exercised
  rollback during adoption, projection of the exact preview, publication and
  withdrawal receipts, withdrawal from public reads, and retained publication
  history. The fixture read both cloned source editions through their API before
  copying text into its disposable records.
- At TeamSeed `62d0da5`, the live cooperative package integration audit passed
  39 checks with the TreeDX providers selected, covering governance, scoped
  search, exact observations, publication history, and retained exports.
- The same packed SDK and cooperative profile passed the Historical XML audit.
  The audit exercised founding, failure and retry when a retained artifact was
  unavailable, and exact graph and artifact recovery in both recovery and
  test-copy modes. The restored recovery workspace served the exact edition
  through its authorized MCP resource.

The Platfolio Release workflow now prepares and attests a plugin SDK tarball
through the stable platform release gate. The local rehearsal built and
installed the tarball in an empty consumer and loaded both public entry points.

## Hosted release gate

The local Knowledge bundles use fixture admission. A hosted release still
requires a publishable Platfolio SDK and host, an attested TreeSeed package
from the reviewed workflow, and the Server staging-admission and runner-update
rehearsal on the approved target. Existing hub cutovers require their own
retained-data rehearsals and write pauses.

Platfolio’s existing staging workflow published signed Server candidate
evidence for `6d13e3eb`. The hosted candidate containing the Knowledge change
has a separate admission and update gate. [Server staging baseline](https://github.com/fractalsynapse/platfolio/actions/runs/51196484590/job/158161401591)
The open Server owner-setup review touches the shared OpenAPI, MCP, and sitemap
contracts. Compare the changes again before merge and refresh exact-revision
approval if the combined contracts change. [Server contract review](https://github.com/fractalsynapse/platfolio/pull/646)

The local SDK used the version already pinned by TeamSeed. Assign the SDK a
new release identity for publication and verify that exact candidate in TeamSeed.

## SDK release candidate 0.1.0-beta.35

The December 23 release rehearsal used TreeSeed SDK source `c579e2d`,
Platfolio host source `41a7211a`, and TeamSeed source `62d0da5`. At build
time the staging refs matched the baselines above. The tested Platfolio
catalogs matched `2ea99754e31152918cde3a7a6af9e96b9cf51063`.

TreeSeed assigned `0.1.0-beta.35` and refreshed the publication lock. A clean
`npm ci` and build reproduced the package byte for byte. Both clean TeamSeed
builds used the packed SDK with version `0.1.0-beta.35` and SHA-256
`29048a82661ae3de0f7e39207a8167d479fe5a996b3cc4fc888eaac02e3c20c3`.
The consumer lock recorded the tarball's SHA-512 integrity. Its cooperative
profile lock was regenerated in disposable checkouts.

TeamSeed passed `npm test`, including its contract and extension checks, 33 unit
checks, and 12 visual-gate checks. With real TreeDX storage selected through
the cooperative profile, `treeseed-split-adoption`, `integration` (39 checks),
and `historical-xml` all passed. The adoption run preserved the exact
edition through adoption, publication, and withdrawal. The Historical XML run
verified retained bytes and the cooperative graph in recovery and test-copy.
The cooperative catalog also selected the SDK exchange through a TeamSeed
authority policy. A foreign group made zero outbound requests and an eligible
editor reached the exact release endpoint in the scope fixture.

The Platfolio public SDK and TreeSeed adapter tarballs reproduced their
previous `1.0.0` hashes. The combined rehearsal passed again with the beta.35
SDK and reused the published Server `0.13.15` and `0.13.16` artifacts. Server
source, releases, and hosted runner state were outside this release rehearsal.
The 44 local Platfolio runner checks passed. The candidate API, site, and
identity images started locally, and the API image reported `41a7211a` and
matched the reviewed plugin-profile digest.
The beta.35 TreeSeed platform image passed the full standalone publishing
audit, including exact release withdrawal, export, recovery, and test-copy
restore.

The release inputs are local candidates. A hosted rebuild must match the
reviewed tarball before reusing its TeamSeed evidence. Platfolio's hosted
Server admission and update rehearsal, protected publication, attested
Knowledge admission, and per-hub cutover approval remain release gates.

## Rebuilt Platfolio host on staging `ebd43471`

The combined host at `40344318dc930bfe1b7dc868669a6f7b133f470e` includes
the separate Server workspace sign-in change from staging. Its sitemap,
OpenAPI, and MCP files match the approved contract revision
`0ca1a565bdcaa520053e894b719a13c35c6c2e72` byte for byte. The Server
integration and staging workflow match the staging baseline.

The rebuilt API, site, and identity images passed local startup. The packaged
spoke passed API readiness, MCP authentication, worker setup, and report scope
checks with PostgreSQL, Keycloak, and OpenBao. The exact beta.35 SDK and packed
adapter passed the two-hub Knowledge round trip again. Published Server 0.13.15
and 0.13.16 retained independent pins through Cordis lifecycle changes in both
activation orders. On pinned Node 22.22.1, `pnpm run verify` recorded 983
passes and 39 fixture-dependent skips, and all 44 local runner checks passed.
A clean rebuild reproduced the Platfolio plugin SDK tarball byte for byte.

The published Server 0.13.17 tarball verified against the official signer
workflow and tag. It carries the previous Server contract digest
`sha256:0f2b8dd7db72060bb5aedda1bec1045042905f7348fd04e628f7f0ec0712d291`.
Current staging and the combined host both expect
`sha256:347c25b00479e16ae4c6dbbd2d761899ba8f923dea53441ebe77312908814d46`
and reject it at admission. The Knowledge contract digest stayed the same.

The hosted workflow at `ebd43471` recorded a signed Server staging candidate.
Admission and the enrolled runner update on the combined host remain open.
Publication and live cutovers remain on hold. The SDK tarball is unchanged,
so the TeamSeed beta.35 evidence above applies to the same package bytes.
[Hosted staging baseline](https://github.com/fractalsynapse/platfolio/actions/runs/51285021314)

## Portable Platforms deployment

TreeSeed hosting follows Platfolio's standard Platforms flow. The beta.35
rehearsal used a separate Marketplace source file with an app container,
readiness on port 4322, a retained export volume, and environment-specific
PostgreSQL and OIDC inputs. The current source for both private and Platforms
installs is [`compose.platfolio.yaml`](../../../compose.platfolio.yaml). It
declares managed PostgreSQL, shared OIDC, and shared or bundled TreeDX.

At Platfolio `40344318`, the normal hosted deployment compiler produced a
portable Platforms publication recipe for the exact beta.35 image digest.
Platfolio accepted the bundle and acquisition receipt, then compiled the
buyer's placement. The real Cordis Railway adapter used an isolated transport
to apply the placement, read back the exact retained manifest digest, and
replay the same placement without a new deployment. The exact local image
booted with the resulting environment and a disposable PostgreSQL database
and Keycloak realm. Startup created 60 PostgreSQL tables, `/readyz` returned
ready, and the export mount was writable. Hosted Knowledge admission,
publication, and live cutovers remain on hold.
