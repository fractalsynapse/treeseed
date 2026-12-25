# TreeSeed on Platfolio

## Hosted deployment

Use [compose.platfolio.yaml](../compose.platfolio.yaml) for a private install
and as the source for a published Platforms release. Import the accompanying
[hosting defaults](../.platfolio/hosting.yaml) for HTTPS and readiness settings.
The Compose definition requests a dedicated managed PostgreSQL database and
the spoke's team OIDC issuer. It exposes three inputs for a shared TreeDX
deployment. Build and pin
the `app` image with `TREESEED_IMAGE_PROFILE=hosted`. Each app environment
gets its own PostgreSQL database, OIDC client, and private TreeDX repository.

Deploy TreeDX as a separate Platform in the same spoke and offer the running
app to the workspace as `treedx` contract `1.0.0`. Use Dependencies to request
access for the exact TreeSeed environment and approve it on the TreeDX offer.
The TreeDX operator creates or selects the repository and issues a credential
through the TreeDX API. [TreeDX shared storage setup](https://github.com/fractalsynapse/treedx/blob/staging/docs/runbooks/deploy.md)

In TreeSeed's hosting settings, map the approved service URL to
`TREESEED_TREEDX_ORIGIN` and the repository ID to `TREESEED_TREEDX_REPOSITORY`.
Place the issued token in the spoke Vault as `TREESEED_TREEDX_CONTENT_TOKEN`.
Review those mappings before deploying. To rotate the credential, place a
new one for the same repository, verify the application, then revoke the old
grant. Moving to another storage deployment requires a data transfer review.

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
team. Add the following app inputs to the hosting recipe when enabling it.
Keep the publisher token and the preview access key in the spoke Vault.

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

## Identity and maintenance

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For an installation that enables in-app credential changes, add app mappings for `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET`. Enable username edits in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Add `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages and share the `TREESEED_ACCOUNT_CODE_SECRET` across app replicas. Add `TREESEED_PUBLIC_READER_ORIGIN` when the installation uses a separate public reader. The deployment definition supplies only the inputs required by the base installation.

For a fresh installation, review the plan for an empty managed PostgreSQL database and a scoped TreeDX repository. Confirm the export volume at `/var/lib/treeseed/exports`. Use [compose.yaml](../compose.yaml) for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data, the TreeDX repository, and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
