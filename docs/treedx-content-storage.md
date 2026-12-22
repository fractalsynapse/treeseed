# TreeDX content storage

TreeSeed stages immutable publishing content in private TreeDX repositories.
PostgreSQL remains authoritative for permissions, edition identities, reviews,
adoption, release state, and the operation records that make a staged object
visible. A derivative supplies its own record policies and archive mappings
through the same TreeSeed services.

The first increment adds an explicitly selected Cordis storage provider. The
caller supplies a repository authorized for the content and a durable operation
ID. The provider stages files on a ref tied to that operation, verifies their
bytes at the resulting commit, and returns exact locators. Replaying the same
operation verifies and returns the saved content. A different file set or
different bytes for the same ID conflict. A caller can publish a locator only
after its own authority and revision checks succeed.

The provider is exported as `@fractalsynapse/treeseed/publishing/treedx-content-storage`.
Configure its `origin` in the Cordis profile and supply its restricted service
credential as `TREESEED_TREEDX_CONTENT_TOKEN` in the runtime environment. The
credential can read and write the managed content repositories and their
content refs. Repository allocation belongs to the calling application. Exact
reads use TreeDX's preserved commit refs and verify the saved SHA-256.

## Stage existing editions

Include the storage provider and
`@fractalsynapse/treeseed/publishing/treedx-edition-backfill` in a maintenance
profile layered on the installation profile. Build that profile's lock. Choose
the installed workspace and a dedicated TreeDX repository for each group.
Omit `--group` to select only editions without a group. The command does not
change PostgreSQL edition rows or route production reads to the staged content.

```sh
trsd --profile maintenance treedx backfill-editions --workspace standalone \
  --group <group-id> --repository <treedx-repo-id> --mode stage
```

Pass each returned `nextAfter` value as `--after` until it is null. A page with
an interrupted response can be submitted again. From the beginning of the same
scope, use `--mode verify` to validate all staged editions without writes. The
command reports missing editions with a nonzero exit status and treats changed
bytes as a conflict. A final verification pass during a write pause is needed
because new edition IDs can sort before an earlier cursor.

The production profile continues to serve from existing storage during the
backfill. Release payloads, retained exports, transaction cutover, and archive
restoration still require their own backend changes. [Publishing service boundaries](architecture.md#independent-service-providers)
