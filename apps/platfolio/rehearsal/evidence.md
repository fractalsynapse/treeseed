# Backend candidate evidence

The December 22, 2026 rehearsal used Platfolio staging `6d13e3eb`,
TreeSeed staging `98e8b61`, and TeamSeed staging `a8ab169`.
The approved Platfolio catalogs match exact revision
`2ea99754e31152918cde3a7a6af9e96b9cf51063`.

| Artifact | Exact identity |
| --- | --- |
| TreeSeed SDK candidate, version used for local rehearsal | `0.1.0-beta.34`, SHA-256 `9da64a775e4662399b5ccd0dc6a02c03b6618b6d4d639a2efb254cb7abdc7d38` |
| Packed TreeSeed integration | `@platfolio/treeseed@1.0.0`, SHA-256 `9f4f39c082ae496fad8648f647c93aca5993b8a4000308a075d678e244faff5c` |
| Published Server baseline | `@platfolio/server@0.13.16`, contribution digest `sha256:317be09b5ec6eb567d15e17bb114df284ed8cc5421aad74488d27eec7b4da804` |
| TreeDX | `@treeseed/treedx@0.3.0-rc.18`, Linux amd64 image `sha256:f82c355ea03b7d542b391f019bf87dce422ccb1cb68808a64849d9aeb6316d93` |

## Local acceptance

- The assembled Platfolio hub admitted the packed TreeSeed adapter through a
  reviewed Cordis pin and served records through the approved HTTP and MCP
  operations. The disposable PostgreSQL and TreeDX services verified publication
  receipts, exact bytes, and search. Two separate TreeSeed databases used the
  packed SDK to publish A, connect and import it, publish B while retaining the
  exact A pin, and withdraw A. The destination retained the citation and the
  source-to-local edition mapping.
- The real Cordis driver mounted Server and Knowledge in both orders. It
  exercised Server 0.13.15 and 0.13.16 upgrades and rollback and used a second
  local Knowledge artifact for the Knowledge upgrade and rollback. Disabling
  either integration preserved the other revision and started work. The
  production-pinned GitHub CLI verified the published Server 0.13.16 attestation.
- TreeSeed’s publishing audit covered export, backup, recovery, and test-copy
  restore on the standalone profile. The packed TreeDX providers staged,
  verified, and cut over retained editions and release payloads, retained
  portable export bytes, replayed a rolled-back write, and verified reverse
  transfer.
- The clean TeamSeed build installed the exact packed SDK and passed the
  contract, extension, unit, and visual-gate checks. A profile layered on the
  real cooperative catalog selected the TreeDX providers and a TeamSeed-owned
  exchange policy. It cut over a retained governing edition and read the
  original pin through TeamSeed’s backend. The exchange service denied a
  foreign group before attempting a marketplace request.

## Hosted release gate

The local Knowledge bundles use fixture admission. A hosted release still
requires a publishable Platfolio SDK and host, an attested TreeSeed package
from the reviewed workflow, and the Server staging-admission and runner-update
rehearsal on the approved target. Existing hub cutovers require their own
retained-data rehearsals and write pauses.
