# TreeSeed on Platfolio

## Platforms installer candidate

The [marketplace recipe](../compose.marketplace.yaml) declares managed
PostgreSQL, shared OpenID Connect, and a choice of shared or bundled TreeDX.
Each installation gets its own PostgreSQL database. A shared issuer uses
a distinct public PKCE client for each installation with
`/auth/callback` and `/auth/identity/callback` registered as exact callbacks.
The pinned TreeDX companion uses a private service and a durable volume.
Each mode needs a repository and credential scoped to the installation.

The hosted image builds with `TREESEED_IMAGE_PROFILE=hosted` and selects
TreeDX-backed editions, collection releases, and exports through its locked
Cordis profile. The installer maps dependency outputs to named inputs from
the recipe. The administrator supplies `TREESEED_ADMIN_EMAIL`. Before it
opens its listener, the image applies the locked migrations to PostgreSQL.

The current installer can compile the managed PostgreSQL placement. Shared
OIDC needs a pre-start public-client grant, and the TreeDX placements need a
worker that can reconcile repository access. Both requirements block apply.
Use the hosted image with disposable pre-provisioned dependencies for local
rehearsals.

The `@platfolio/treeseed` Knowledge adapter is activated separately on the
Platfolio hub. The Knowledge catalog can share the TreeDX service under its
own scoped grant and release repositories.
[TreeDX storage](treedx-content-storage.md) · [Knowledge adapter](../apps/platfolio/README.md)

## Private deployment with managed PostgreSQL

Import [compose.platfolio.yaml](../compose.platfolio.yaml) and [.platfolio/hosting.yaml](../.platfolio/hosting.yaml) from a reviewed TreeSeed release with startup migration support. Select its prebuilt `app` image using `component-release.json`, which identifies the source commit and GHCR digest. Give Platfolio read access to the GHCR package. Review the HTTPS port (4322), `/readyz`, and the managed PostgreSQL mappings.

Create a separate PostgreSQL database and identity realm for each environment. Set `TREESEED_ORIGIN` to the public HTTPS origin, `TREESEED_ISSUER` to the exact HTTPS OIDC issuer, and `TREESEED_ADMIN_EMAIL` to the verified address of the initial administrator. If the identity provider has a private backchannel, set `TREESEED_IDENTITY_ORIGIN` to its origin. Configure the `treeseed-web` public OIDC client for authorization code with PKCE and register the public application origin plus `/auth/callback` as its redirect URI. Configure the identity provider’s verification and recovery email before onboarding users. Use [the publication deployment settings](../deployment.yml) as the client reference.

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For in-app credential changes, enable edits to usernames in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Map `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET` into the app. Configure `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages, and give all app replicas the same secret in `TREESEED_ACCOUNT_CODE_SECRET`. Configure `TREESEED_PUBLIC_READER_ORIGIN` only when the installation sends public browser readers to a separate site.

For a fresh installation, review the plan for an empty managed PostgreSQL database. At startup, `trsd serve` checks the locked profile, applies pending migrations to the mapped database, and opens the listener after they commit. Confirm the export volume at `/var/lib/treeseed/exports`. Edition and collection release snapshots use the publishing database. Use the regular `compose.yaml` for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
