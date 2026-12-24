# TreeSeed on Platfolio

## Hosted deployment

Use [compose.platfolio.yaml](../compose.platfolio.yaml) for a private install
and as the source for a published Platforms release. Import the accompanying
[hosting defaults](../.platfolio/hosting.yaml) for HTTPS and readiness settings.
The Compose definition declares a managed PostgreSQL database, the spoke's
team OIDC issuer, and a binding to a shared TreeDX deployment. Build and pin
the `app` image with `TREESEED_IMAGE_PROFILE=hosted`. Each app environment
gets its own PostgreSQL database, OIDC client, and private TreeDX repository.

Deploy TreeDX as a separate Platform in the same spoke and offer the running
app to the workspace as `treedx` contract `1.0.0`. Configure the spoke's locked
Cordis profile with the
[TreeDX shared repository provider](https://github.com/fractalsynapse/treedx/tree/staging/packages/platfolio-binding)
in the API and installation worker. The TreeDX operator supplies the
provisioning authority in the spoke's Vault for the offered service.
Approve the request for the exact TreeSeed app environment and select the
approved binding in its hosting mappings. The binding delivers the provider's
`origin`, `repository-id`, and repository-scoped `token` before startup.
Reusing an existing binding preserves its repository. Changing to a
different storage deployment requires a data transfer review.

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

## Identity and maintenance

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For an installation that enables in-app credential changes, add app mappings for `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET`. Enable username edits in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Add `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages and share the `TREESEED_ACCOUNT_CODE_SECRET` across app replicas. Add `TREESEED_PUBLIC_READER_ORIGIN` when the installation uses a separate public reader. The deployment definition supplies only the inputs required by the base installation.

For a fresh installation, review the plan for an empty managed PostgreSQL database and a scoped TreeDX repository. Confirm the export volume at `/var/lib/treeseed/exports`. Use [compose.yaml](../compose.yaml) for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data, the TreeDX repository, and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
