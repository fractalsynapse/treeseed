# TreeSeed on Platfolio

## Hosted deployment

Use [compose.platfolio.yaml](../compose.platfolio.yaml) for a private install
and as the source for a published Platforms release. Import the accompanying
[hosting defaults](../.platfolio/hosting.yaml) for HTTPS and readiness settings.
The Compose definition includes a dedicated PostgreSQL service and declares
shared sign-in and book storage dependencies. Build and pin
the `app` image with `TREESEED_IMAGE_PROFILE=hosted`. Each app environment
gets its own PostgreSQL database, OIDC client, and private TreeDX repository.

Deploy TreeDX as a separate Platform in the same spoke and offer the running
app to the workspace as `treedx` contract `1.0.0`. Use Dependencies to request
access for the exact TreeSeed environment and approve it on the TreeDX offer.
[TreeDX shared storage setup](https://github.com/fractalsynapse/treedx/blob/staging/docs/runbooks/deploy.md)

Select the approved TreeDX service under **Workspace services**. When the
deployment is applied, the spoke requests a repository and scoped credential
from TreeDX and retains the response in its Vault. The recipe maps the verified
origin, repository ID and credential to the app's TreeDX inputs before it
starts. An existing environment keeps its binding and repository on retry.
Moving to another storage deployment requires a data transfer review.

For sign-in, Platfolio registers `/auth/callback` and
`/auth/identity/callback` against the reviewed app origin in the spoke's
application realm. The administrator supplies `TREESEED_ADMIN_EMAIL`.
TreeSeed applies its PostgreSQL migrations before opening its listener.

The separate `@platfolio/treeseed` integration is activated on the
marketplace hub for Knowledge exchange. Its catalog, search, and jobs use
Platfolio's PostgreSQL in a dedicated schema. The hub retains immutable export
XML in a private R2 bucket. TreeSeed book and edition storage uses TreeDX on
the spoke.
[TreeDX storage](treedx-content-storage.md) · [Knowledge adapter](../apps/platfolio/README.md)

### Automatic Knowledge distribution

The hosted Cordis profile can pair an installation to a Knowledge publisher
team. The Platforms recipe declares the optional
`TREESEED_PLATFOLIO_KNOWLEDGE_CONNECTION_SECRET` input. Save it in the spoke
Vault and apply the app restart through Platfolio. Use a JSON object with
`origin`, `teamId`, `sourceInstallationId`, `reuseTerms`, `credential`, and
`stagingKey` for a private preview rehearsal. A consuming hub needs only
`origin` and the applicable `stagingKey`. Keep the complete connection in a
single Vault entry so a restart sees one consistent pairing.

Existing installations can continue to supply the individual environment inputs.

| Input | Value |
| --- | --- |
| `TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN` | HTTPS origin of the Platfolio API |
| `TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID` | Paired publisher team ID |
| `TREESEED_PLATFOLIO_KNOWLEDGE_INSTALLATION_ID` | Stable source ID on the publisher grant |
| `TREESEED_PLATFOLIO_KNOWLEDGE_REUSE_TERMS` | Reuse terms applied to the installation’s syndicated collections |
| `TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER_ACCESS_TOKEN` | Publisher grant for that source ID and the TreeSeed HTTPS origin |
| `TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY` | Preview-only access key when targeting a private staging catalog |

After pairing, a collection release confirmed by an authorized publisher
queues its exact XML for delivery. TreeSeed records the publication and the
delivery intent in one transaction and retains the XML in its existing
TreeDX repository. The worker retries against the selected catalog. A source
withdrawal queues withdrawal of the same marketplace release. Releases
published before pairing require a separate publication decision.

### Consume an exact Knowledge release

Set `TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN` on the hosted profile. For preview,
also supply `TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY` from the Vault.
A consuming hub needs no team pairing or publisher token. Configure the
profile and apply its migrations before running Knowledge commands.

In TreeSeed, open the destination working group and choose **Knowledge marketplace**. Search and review the exact release, then choose **Pin this release**. Open the pin and choose **Sync editable copy** to import its editions. The receipt stays with the pin and links to the private records. [Knowledge workflow](workflows.md#find-and-sync-marketplace-knowledge)

For installation operations, run the commands from a trusted TreeSeed installation shell. Pass the
verified email of an existing local account with `--account`. Discovery and
review require group read access. Pinning and importing require group edit
access. The CLI resolves the account and role in the destination's database.

```sh
trsd --profile hosted knowledge find --account "$ACCOUNT" --group "$GROUP" --query "$QUERY"
trsd --profile hosted knowledge review --account "$ACCOUNT" --group "$GROUP" --listing "$LISTING" --release "$RELEASE"
trsd --profile hosted knowledge pin --account "$ACCOUNT" --group "$GROUP" --listing "$LISTING" --release "$RELEASE" --sha256 "$SHA"
trsd --profile hosted knowledge import --account "$ACCOUNT" --connection "$CONNECTION" --sha256 "$SHA"
```

Use the exact IDs from discovery. Review the citation, editions, reuse terms,
and SHA-256 before confirming the pin. Supply the saved connection ID and
reviewed SHA-256 to import. TreeSeed verifies the exact XML and returns the
source-to-local edition mapping. Repeating the command returns the same
receipt. Use `knowledge inspect` or `knowledge search` with the connection ID
to check availability or search the pinned release. Explicit withdrawal
makes the pin unavailable and preserves its citation and editable copies.

## Identity and maintenance

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For an installation that enables in-app credential changes, add app mappings for `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET`. Enable username edits in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Add `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages and share the `TREESEED_ACCOUNT_CODE_SECRET` across app replicas. Add `TREESEED_PUBLIC_READER_ORIGIN` when the installation uses a separate public reader. The deployment definition supplies only the inputs required by the base installation.

For a fresh installation, review the plan for an empty bundled PostgreSQL database and a scoped TreeDX repository. Confirm the export volume at `/var/lib/treeseed/exports`. Use [compose.yaml](../compose.yaml) for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data, the TreeDX repository, and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
