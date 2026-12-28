# TreeDX content storage

TreeSeed can select Cordis providers for edition bodies, publication payloads,
and retained XML and Markdown artifacts. PostgreSQL records identities, edition
order, authority, review and adoption state, visibility, and operation receipts.
The providers verify immutable objects at their exact TreeDX commit before
retaining a locator. The original publication and document services keep their
transaction boundaries and policy hooks. A committed object requires its
configured TreeDX service to serve the verified bytes.

## Select the providers

Add these plugins to a profile layered on the installation’s existing profile
and build its lock. Use managed repositories reachable only through the private
TreeDX service. The storage plugin accepts its service origin as `origin` and
reads `TREESEED_TREEDX_CONTENT_TOKEN` from the environment. Supply it to both
the app and migration command processes. For container deployments, pass the
secret through the hosting environment or an installation-local Compose
override. The profile lock contains the service origin and repository IDs.

For a fresh hosted installation, add the
`@fractalsynapse/treeseed/profiles/hosted-storage` bundle alongside the
installation's publication profile. It selects the TreeDX content providers
through Cordis and receives the deployment's `TREESEED_TREEDX_ORIGIN` and
`TREESEED_TREEDX_REPOSITORY` through the environment. Supply the same scoped
`TREESEED_TREEDX_CONTENT_TOKEN` through the secret store. Profiles with
explicit repository and origin settings retain those settings. Use the
backfill runbook before selecting these providers on an existing hub.

| TreeSeed SDK entry point | Role |
| --- | --- |
| `@fractalsynapse/treeseed/publishing/treedx-content-storage` | Stage, verify, and read exact immutable TreeDX objects |
| `@fractalsynapse/treeseed/publishing/treedx-document-versions` | Persist edition content through the stock document-version seam |
| `@fractalsynapse/treeseed/publishing/treedx-edition-backfill` | Page through an installed workspace’s edition content by group |
| `@fractalsynapse/treeseed/publishing/treedx-release-service` | Persist publication payloads and migrate publication history |
| `@fractalsynapse/treeseed/publishing/treedx-export-storage` | Persist retained exports and the components of portable backups |

Set `repository` to the exact managed TreeDX repository ID for each of the
document, release, and export providers. The document backfill command takes a
repository argument. Use the repository selected by the document provider for
both backfill and production. Publish and document providers belong in the
installation profile alongside the installation’s existing policies.

## Rehearse, migrate, and cut over

Rehearse on a disposable copy with the same profile, starting migration history,
and retained content. Select the candidate providers in the maintenance profile
and apply the appended migrations. Keep the legacy provider serving during the
initial staging pass. Run pages in `stage` mode, passing each returned
`nextAfter` as `--after`. Run from the beginning in `verify` mode to check all
records. Omit `--group` for organization-wide editions and use a separate pass
for each group.

```sh
trsd --profile maintenance treedx backfill-editions --workspace <workspace> \
  --group <group> --repository <edition-repository> --mode stage
trsd --profile maintenance treedx backfill-releases --workspace <workspace> --mode stage
trsd --profile maintenance treedx backfill-artifacts --kind xml --mode stage
```

Repeat the last command for `md` and `blob`. Record the IDs, counts, and checksum
verification of the final pages. Pause writes and background jobs for the final
reconciliation. Retain a verified PostgreSQL checkpoint at this pause and keep
the legacy artifact directory intact. Run the edition and release commands in
`cutover` mode. A page with any absent or mismatched object cannot commit its
pointer changes. Artifact staging stores the new locators while the legacy
artifact files remain in place. After verification, boot the selected providers
and exercise exact reads and export downloads before reopening writes. Exercise
new writes in the disposable rehearsal before cutting over the live hub.

If cutover fails before reopening writes, reconnect the legacy profile to the
verified PostgreSQL checkpoint and the retained legacy artifact directory. For
a rollback after reopening, pause writes and background jobs and run all three
commands in `reverse` mode, checking each page. Reverse transfer reads
checksummed objects from TreeDX before restoring the PostgreSQL payloads or
legacy artifact files. Keep the source and destination stores until both checks
and recovery are complete.

Historical knowledge backups include the materialized content of stored
editions and releases. Restoring with the TreeDX providers creates new
destination-local locators. Backups preserve marketplace import provenance in
the local edition content. Outbound jobs and connections are installation
records. Pair the destination with the approved marketplace and reconnect pins
during recovery.
