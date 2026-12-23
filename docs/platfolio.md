# TreeSeed on Platfolio

## Hosted deployment

Use [compose.platfolio.yaml](../compose.platfolio.yaml) for a private install
and as the source for a published Platforms release. Import the accompanying
[hosting defaults](../.platfolio/hosting.yaml) for HTTPS and readiness settings.
The Compose definition declares managed PostgreSQL, shared OpenID Connect,
and a choice of shared or bundled TreeDX.
Each installation gets its own PostgreSQL database. A shared issuer uses
a distinct public PKCE client for each installation with
`/auth/callback` and `/auth/identity/callback` registered as exact callbacks.
The pinned TreeDX companion uses a private service and a durable volume.
Each mode needs a repository and credential scoped to the installation.

Build and pin the `app` and `treedx` services from the reviewed checkout for
a portable Platforms release. The `app` image uses
`TREESEED_IMAGE_PROFILE=hosted` and selects TreeDX-backed
editions, collection releases, and exports through its locked Cordis profile.
The installer maps dependency outputs to the inputs declared in Compose.
The administrator supplies `TREESEED_ADMIN_EMAIL`. TreeSeed applies its
locked PostgreSQL migrations before opening its listener.

The Railway worker provisions TreeDX before TreeSeed starts. Shared TreeDX
uses an approved service request and a delegated authority in the worker's
Vault. The shared service must support repository-scoped writable workspaces.
For bundled TreeDX, the pinned companion initializes the repository on its
private data volume before it reports ready. Use a reviewed
full-environment redeploy to renew the TreeDX credential before its 90-day
expiry. The installer also verifies the public PKCE client before
startup using the approved shared identity request and the realm owner's
delegated application manager.

The `@platfolio/treeseed` Knowledge adapter is activated separately on the
Platfolio hub. The Knowledge catalog can share the TreeDX service under its
own scoped grant and release repositories.
[TreeDX storage](treedx-content-storage.md) · [Knowledge adapter](../apps/platfolio/README.md)

## Identity and maintenance

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For an installation that enables in-app credential changes, add app mappings for `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET`. Enable username edits in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Add `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages and share the `TREESEED_ACCOUNT_CODE_SECRET` across app replicas. Add `TREESEED_PUBLIC_READER_ORIGIN` when the installation uses a separate public reader. The deployment definition supplies only the inputs required by the base installation.

For a fresh installation, review the plan for an empty managed PostgreSQL database and a scoped TreeDX repository. Confirm the export volume at `/var/lib/treeseed/exports`. Use [compose.yaml](../compose.yaml) for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data, the TreeDX repository, and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
