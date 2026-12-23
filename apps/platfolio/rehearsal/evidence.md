# Backend candidate evidence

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
