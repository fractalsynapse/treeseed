# TreeSeed on Platfolio

## Platforms hosting rehearsal

A complete TreeSeed installation needs its own PostgreSQL database, a shared
OIDC realm for hosted sign-in, and a TreeDX service when using TreeDX-backed
content. The recipe below verifies the app through Platfolio's standard
hosting interface with dependencies supplied by the environment. The complete
Platforms installation still needs to resolve those dependencies.

Import [compose.marketplace.yaml](../compose.marketplace.yaml) in a private
Platfolio workspace using the source tag that corresponds to the reviewed
TreeSeed image in `component-release.json`. For a GitHub import, choose
**Compose options → Continue without hosting defaults**. The repository's
default hosting file applies to the managed PostgreSQL recipe below.
Select the exact prebuilt image
for `app`. Review a public HTTPS mapping on port 4322, the `/readyz` health
check, the `exports` mount, and startup from the image.

The complete Platforms installation should provision the application database
with the provider and wire its outputs into the app. It should bind the
installation to a shared TreeDX service or provision a dedicated TreeDX
instance with durable storage. Each TreeSeed installation needs private
repositories and a scoped credential. The Platfolio Knowledge catalog uses
its own TreeDX credential and release repositories. The same TreeDX service
can host these repositories under separate grants.

The portable recipe uses a PostgreSQL database and OIDC issuer reachable from
the selected hosting environment. Set `TREESEED_ORIGIN`, `TREESEED_ISSUER`,
and `TREESEED_ADMIN_EMAIL`. Set `TREESEED_IDENTITY_ORIGIN` to the issuer’s
origin without the realm path, or to the issuer’s private backchannel origin.
Supply `PGHOST`, `PGPORT`, `PGDATABASE`, and `PGUSER` per environment and
map `PGPASSWORD` through the workspace’s secret store. The image applies its
locked migrations before opening the listener. Each installation needs its own
database and identity realm, including the client and redirect settings below.

TreeDX content storage and the TreeSeed exchange are selected through the
installation’s locked Cordis profile. Package the reviewed profile in the
installation image and select it with `TREESEED_PROFILE` when reviewing the
deployment. Map `TREESEED_TREEDX_CONTENT_TOKEN` and
`TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER` as named Vault secrets where required.
The separate `@platfolio/treeseed` adapter is reviewed and activated on the
Platfolio hub for Knowledge marketplace access.
[TreeDX storage](treedx-content-storage.md) · [Knowledge adapter](../apps/platfolio/README.md)

A shared issuer can register a distinct public OIDC client for each
installation. Set `TREESEED_OIDC_CLIENT_ID` to that client's ID and
register the two login callbacks, `/auth/callback` and
`/auth/identity/callback`, on the installation origin.

## Private deployment with managed PostgreSQL

Import [compose.platfolio.yaml](../compose.platfolio.yaml) and [.platfolio/hosting.yaml](../.platfolio/hosting.yaml) from a reviewed TreeSeed release with startup migration support. Select its prebuilt `app` image using `component-release.json`, which identifies the source commit and GHCR digest. Give Platfolio read access to the GHCR package. Review the HTTPS port (4322), `/readyz`, and the managed PostgreSQL mappings.

Create a separate PostgreSQL database and identity realm for each environment. Set `TREESEED_ORIGIN` to the public HTTPS origin, `TREESEED_ISSUER` to the exact HTTPS OIDC issuer, and `TREESEED_ADMIN_EMAIL` to the verified address of the initial administrator. If the identity provider has a private backchannel, set `TREESEED_IDENTITY_ORIGIN` to its origin. Configure the `treeseed-web` public OIDC client for authorization code with PKCE and register the public application origin plus `/auth/callback` as its redirect URI. Configure the identity provider’s verification and recovery email before onboarding users. Use [the publication deployment settings](../deployment.yml) as the client reference.

When hosting Keycloak for TreeSeed, build the themed identity image with `npm run deployment -- prepare` followed by `docker compose build identity` from the repository root. Set `TREESEED_ORIGIN` in the identity container so the login pages can link back to the application. Choose `treeseed` as the realm’s login theme in Realm settings → Themes. Fresh local Compose installations choose it on realm import. If the local realm already exists, select the theme in the console after rebuilding the identity container. [Shared Keycloak image](../config/deployment/keycloak.Dockerfile) · [Theme source](../config/keycloak/themes/treeseed/login)

For in-app credential changes, enable edits to usernames in the TreeSeed realm and provision a Keycloak service client permitted to read and update its users. Map `TREESEED_KEYCLOAK_ADMIN_CLIENT_ID` and `TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET` into the app. Configure `TREESEED_ACCOUNT_SMTP_URL` and `TREESEED_ACCOUNT_MAIL_FROM` for verification messages, and give all app replicas the same secret in `TREESEED_ACCOUNT_CODE_SECRET`. Configure `TREESEED_PUBLIC_READER_ORIGIN` only when the installation sends public browser readers to a separate site.

For a fresh installation, review the plan for an empty managed PostgreSQL database. At startup, `trsd serve` checks the locked profile, applies pending migrations to the mapped database, and opens the listener after they commit. Confirm the export volume at `/var/lib/treeseed/exports`. Edition and collection release snapshots use the publishing database. Use the regular `compose.yaml` for local development.

Record the prior image digest and take a consistent snapshot of PostgreSQL, identity data and the export volume before upgrades. Check readiness, public sign-in, group access, exact release reads, Markdown export and withdrawal on a disposable copy before traffic is enabled. To roll back, use the prior digest on compatible storage or restore the coordinated snapshot after accounting for writes since the snapshot.
