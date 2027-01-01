# TreeSeed workflow inventory

This inventory describes TreeSeed’s standalone `publication` profile as released in [0.1.0-beta.19](https://github.com/fractalsynapse/treeseed/releases/tag/0.1.0-beta.19). The publishing journey runs from a provisioned account through working-group access, book editions, and an ordered collection release. An authorized reader can cite or download the exact release after a newer one goes live, for as long as that release stays public. [Visual design index](design-index.md) · [Browser sitemap](sitemap.yaml) · [OpenAPI catalog](openapi.yaml) · [MCP catalog](mcp.yaml)

**Start with the task.** [Provision and sign in](#identity-and-first-access) · [Manage account settings](#manage-an-existing-account) · [Create and access a group](#workspace-and-working-groups) · [Write and compare editions](#books-and-editions) · [Publish or withdraw a collection release](#collections-and-publication) · [Read, cite, or download](#public-discovery-reading-citation-and-export) · [Import, back up, or restore](#import-xml-export-backup-and-restore) · [Use HTTP or MCP](#api-and-mcp-consumer-workflows) · [Run or extend the platform](#installation-and-extension-workflows)

## Application composition

TreeSeed integrates the profile, Cordis services, web build, and browser, HTTP, and MCP gateways. Derivatives extend the publication bundle through the SDK. [Architecture](architecture.md) · [Standalone mockups](mockups/README.md)

## Roles and boundaries

| Role | What they can do |
| --- | --- |
| Public visitor | Discover published collections, read current and exact releases, follow included links, cite a release, download its Markdown or XML, and read the public API and MCP resource. |
| Signed-in user with no group | Open the empty workspace, manage their identity account, and set notice preferences. |
| Group reader | Open the group's private books, editions, comparisons, collections, and release histories. Export and download the group's authorized XML files. |
| Group editor | Use all reader features, create and revise books, link editions, create collections, and import files into the group. |
| Group publisher | Use all editor features, order editions, preview and publish releases, and withdraw releases. |
| TreeSeed installation administrator | Create working groups, grant or remove group access, act as a publisher in every group, manage workspace artwork, and back up or restore the installation. |
| Keycloak realm operator | Provision identities and configure credentials, account actions, and verification and recovery email. This role is independent of the TreeSeed installation administrator. |

Group permissions are scoped to each group. A signed-in user without access gets an unavailable-record response for private group records. A signed-in member with insufficient authority gets a forbidden response when attempting a restricted change. The workspace is shared by the installation and filters its data by group. [Working groups and roles](../packages/workspace/src/working-groups.ts)

## Identity and first access

| Workflow | Entry and steps | Outcome and states |
| --- | --- | --- |
| Provision the first administrator | A realm operator creates the Keycloak identity whose verified email matches `TREESEED_ADMIN_EMAIL`, then provides credentials or sends a Keycloak password setup action. The person signs in to TreeSeed. | The matching verified identity claims administration of the installation. Initial setup uses the identity provider and the first sign-in. |
| Provision a participant | The realm operator creates a Keycloak user. The participant sets a password if required, verifies their email, and signs in to TreeSeed once. | TreeSeed records the account on sign-in so an administrator can find it by verified email when assigning group access. Registration is disabled in the bundled realm. |
| Set an initial password | Open the Keycloak setup link or follow the required password action after temporary-credential sign-in. Enter and confirm the new password. | The credential is set in Keycloak. Invalid values or mismatched confirmation keep the user on the password form. |
| Verify an email address | Follow the Keycloak verification prompt and open the verification email. The provider offers a resend when that screen is available. | TreeSeed requires a verified email claim before accepting the sign-in. Password and verification emails go to Mailpit on local Compose. |
| Sign in and enter the workspace | Choose **Sign in** from the library or open a private workspace URL. Sign in at Keycloak, then return through `/auth/callback`. | Successful sign-in lands on `/work`, including when a private deep link started the journey. Bad credentials stay at Keycloak. An expired or invalid TreeSeed callback or an unverified claim is rejected. |
| Reset a forgotten password | Choose **Forgot Password?** at Keycloak, submit the account email, open the reset email, and enter and confirm a new password. | Keycloak shows a check-your-email state, then the password form on a valid link. The user can sign in again with the new password. Keycloak handles expired or invalid links. |
| Sign out of TreeSeed | Choose **Sign out** from the workspace. | TreeSeed revokes its local application session and returns to the public library. Keycloak's own sign-in session has separate controls. |

[TreeSeed sign-in and session behavior](../packages/access/src/publishing-identity.ts) · [Realm settings](../deployment.yml) · [Keycloak login and recovery templates](../config/keycloak/themes/treeseed/login/)

### Manage an existing account

Open **Account** from the TreeSeed workspace. TreeSeed owns the forms, session checks, verification-code workflow, and receipts. Its identity-provider adapter stores the credential.

| Workflow | Entry and steps | Outcome |
| --- | --- | --- |
| Change username | Open **Account → Change username**, edit the username, and save. | Use the new username at the next sign-in. The current TreeSeed session remains available. |
| Change verified email | Choose **Change email**, reauthenticate when prompted, and submit the new address. Enter the code sent to the new address. | The confirmed address becomes the verified email. An expired code can be resent, and an uncertain save offers a fresh read of the sign-in details. The local Compose stack sends the messages to Mailpit. |
| Change password | Choose **Change password**, reauthenticate when prompted, use the strength feedback, then enter and confirm the new password. | The identity provider saves the credential. A user who has forgotten the existing password can use the Keycloak reset flow. |
| Read notices and set preferences | Open **Account → Notices** to see new or withdrawn collection releases. Filter to unread notices, open a collection link, or choose **Mark read**. Select topics under **Notice preferences**. | The feed uses the reader’s current working-group access and topic preferences. Read state belongs to the signed-in account. |
| Configure workspace artwork | As installation administrator, open **Workspace branding** from Account. Upload, replace, or remove a PNG for the logo, wordmark, or favicon. | TreeSeed validates the image and saves a new revision. Review current settings after a revision conflict. The reader and workspace use the configured artwork in their application shell. |

[Account screen](../apps/web/src/pages/publishing-account.astro) · [Shared credential workflow](../packages/access/src/sign-in-changes.ts)

## Workspace and working groups

| Workflow | Entry and steps | Outcome and states |
| --- | --- | --- |
| Find an exact edition | Search from **Workspace** or open **Find knowledge**. Choose where to look and, for workspace books, a working group or version filter. | Results show the version and matching section when available. An exact link opens the selected saved edition. Page links are bound to the query, filters and current access. |
| Find work | Open `/work`. Choose a working group to reach its books, or go directly to a collection from the workspace list. | The workspace shows assigned groups, each role, and collections in the visible groups. It has empty states for both lists. |
| Create a working group | As installation administrator, enter a group name in **Workspace → Working groups**, then choose **Create group**. | The new group appears in the workspace. An existing name produces a conflict. |
| Open a working group | Select a group at `/work/groups/{group}`. | Books shows the current edition of each book and authoring controls for editors and publishers. People shows group access and sponsored agent requests. |
| Grant group access | As installation administrator, open **People → Group access**. Enter the participant's verified email and choose reader, editor, or publisher. | The signed-in participant gains the selected group role. Use Manage invitations to invite someone by email. |
| Change or revoke group access | Enter the same participant's email and save another role or **remove**. | The next private request uses the changed authority. Removing access from one group leaves other groups and public releases available under their own rules. |
| Approve or deny an agent request | Open **People → Agent access**, or follow the agent's review link. Check the named agent, purpose and exact edition. Choose when access expires, then grant access or deny the request. | The agent checks the decision through MCP. A one-time grant permits one successful read with retries for the same request. |
| Revoke an agent's access | In People, select **Revoke access** beside the agent and book. Enter a reason and confirm. | Subsequent calls using that grant fail immediately, including retries. The decision and reason remain available in People. |

[Workspace and group handlers](../apps/web/src/publishing/browser.ts) · [Agent access contract](design-index.md#agent-access)

## Books and editions

| Workflow | Entry and steps | Outcome and states |
| --- | --- | --- |
| Write the first edition | As editor or publisher, open a working group, enter a title and Markdown under **New book**, and choose **Save edition**. | The book opens on edition 1. Empty text and text longer than two million characters are rejected. |
| Add, change, or remove a book relationship | In the new book or revision form, choose one saved **Linked edition** from the same working group, or choose **No link**, then save. | The relationship is stored on that exact edition. It appears as a public reader link only when the exact target is also selected in that release. |
| Read the latest private edition | Open a book at `/work/books/{book}`. | The latest edition opens as rendered Markdown, with its edition number and edition navigation. A group reader can read it without authoring controls. |
| Revise a book | As editor or publisher, open the latest edition, update the title, Markdown, or linked edition under **Revise book**, and save. | The save creates a numbered edition and keeps the earlier edition addressable. A stale save is rejected if someone saved a newer edition while the form was open. |
| Read an earlier private edition | On the book page, choose its edition number. Select a section from Contents or **Go to section**. | The saved historical text opens under the same group permissions. Full-screen reading and exact book and section citations are available for each edition. |
| Compare two private editions | Select an edition and choose **Compare** beside another edition of the same book. The comparison adds `compare={edition}` to the URL. | The comparison shows added, removed, changed, or moved sections, or a no-changes state. It does not create an edition. |

[Book edition service](../packages/knowledge/src/publishing-editions.ts) · [Book view and comparison](../apps/web/src/publishing/browser.ts#L136) · [Editor and reader controls](../packages/ui/src/pages.ts)

## Collections and publication

A **collection** is a named series with a public slug. A **release** is the immutable, ordered selection of exact book editions published under that slug. Creating a collection or saving a newer book edition leaves the public library as it was.

| Workflow | Entry and steps | Outcome and states |
| --- | --- | --- |
| Create a collection | As editor or publisher, open a working group, enter the title and public slug in **New collection**, and submit. | The private collection opens at `/work/collections/{id}`. The slug is unique across the installation, up to 100 characters, and accepts lowercase letters and numbers separated by hyphens. |
| Open a collection and inspect its history | Open the collection from the workspace. Review its release history and open any still-public exact release. | An unpublished collection has no history entries. Withdrawn releases are marked. Readers and editors can inspect history, with ordering and withdrawal controls reserved for publishers. |
| Assemble and preview a release | As publisher, give the desired editions contiguous positions beginning at 1. Leave others blank, then choose **Preview release**. | TreeSeed previews 1–100 editions from the collection's group, with at most one edition per book. The preview uses the chosen order and retains only links whose exact targets are included. Invalid order or unavailable selections are rejected. |
| Confirm publication | The same publisher reviews the preview and chooses **Publish this release**. | A successful publication opens the new exact public release and makes it current. The review expires after 30 minutes. A changed or expired review requires a new preview. Repeating a successful confirmation returns the same release. |
| Publish another release | Reopen the collection, select exact editions for the next release, preview, and publish. | The new release becomes current. Earlier releases remain available through their exact links until individually withdrawn. |
| Publish a correction notice | Open **Manage release** for the affected exact release. Add the public notice and review it before confirming. | Readers see the correction notice alongside the original exact wording. The original downloads keep their bytes. |
| Publish a corrected release | Save the intended replacement editions in **Build a release**, then choose **Publish a corrected release** for the affected exact release. Review the public preview and confirm. | The successor becomes current and has its own exact address. The original exact address displays a link to it. |
| Withdraw a release | In **Published releases**, open **Manage release**, choose **Withdraw**, and confirm the exact impact and reason. | Its exact browser page, Markdown download, API response, and MCP resource stop serving it. If the withdrawn release is the most recent one, the collection leaves the library and its current URL stops working. Older exact releases remain available if unwithdrawn, and a new release restores the current route. |

[Collection lifecycle and selection rules](../packages/publication/src/collections.ts) · [Release expiry and lookup](../packages/publication/src/releases.ts)

## Public discovery, reading, citation, and export

| Workflow | Entry and steps | Outcome and states |
| --- | --- | --- |
| Browse or search the public library | On `/`, choose a collection card or use **Search knowledge**. | Search matches collection titles and book passages in current public releases. A passage result opens the exact release and section. |
| Read the current release | Open a collection card or visit `/read/{slug}`. | See the most recent public release under that slug. If the latest release was withdrawn, this URL is unavailable until a new release is published. |
| Read an exact release | Open `/read/{slug}/{release}` from a citation, or use **Release versions** in the reader. | The reader shows the saved title, edition text, and order. Withdrawn releases are unavailable. |
| Navigate inside a release | Choose a book or section in **Contents** or **Go to section**. Use **Full screen** for uninterrupted reading. | Section navigation stays available in full screen. A related link opens the included exact edition. |
| Cite an exact release, book, or section | Open **Cite**, choose what to cite, and copy the citation or its link. | The citation opens the exact release and the selected book or section even after a new release is published. |
| Download the published text | Choose **Download Markdown** or **Download XML** in the reader. | The file contains the saved edition text and order for the selected release. Each download rechecks publication visibility. |
| Hand off to an external public reader | An operator configures a distinct origin via `TREESEED_PUBLIC_READER_ORIGIN`. A visitor opens an authorized current or exact `/read` URL. | TreeSeed checks that the release is public before redirecting the reader request. The external site supplies the destination pages. The standalone library, exact HTTP lookup, and release downloads remain available from TreeSeed under their respective routes. |

[Reader and citation controls](../packages/ui/src/pages.ts) · [Public reader and download routes](../apps/web/src/publishing/reader-feature.ts)

## Import, XML export, backup, and restore

| Workflow | Entry and outcome |
| --- | --- |
| Import a Markdown file | Open a working group, select **Import and export**, and choose a Markdown file and title. Review the checksum and book before confirming. TreeSeed creates a private edition with a new ID. |
| Import a published collection or current editions | As a group editor or publisher, upload a TreeSeed XML file in the destination working group. Review the editions and any collections, then confirm. TreeSeed creates private copies, remaps included sources and file links, and uses the exported collection order in the new private collection's release form. A publisher reviews and publishes the imported selection when it is ready. |
| Export selected private editions as XML | From a working group, select exact editions and choose **Download XML**. The file includes the pinned source, passage, and file revisions and is retained in **XML export history**. Authorized readers can preview its record counts and checksum or download the same file again. |
| Export an exact public release as XML | Choose **Download XML** beside the exact citation and Markdown download. The XML includes the pinned edition order and included relationships. Withdrawal removes access to this XML through the public release URL. |
| Create and download a Historical knowledge backup | As installation administrator, open **Import and export → Backup and restore**, choose **Create backup**, and refresh while it is queued or creating. Open **Backup history** to preview or download a completed backup. The latest-completed link follows the last successful backup. Each exact backup has a cutoff and SHA-256. A failed attempt leaves earlier completed backups available. |
| Restore a Historical knowledge backup | In an empty TreeSeed installation, sign in as its administrator, choose **Restore backup**, upload the file, and review the source, cutoff, destination, and contents. **Recovery** reopens the saved public links. **Test copy** gives only the installation administrator access to restored material. The receipt records the mode. Incomplete uploads, failed checks, expired reviews, and nonempty destinations leave existing records intact. |

The backup preserves exact editions and releases, drafts, reviews, sources, files, saved research references, proposals, homepage order, and group roles. Verified destination accounts reclaim their access and private work by email. Keycloak accounts and deployment configuration are managed separately.

Named preservation agents can export, back up, verify, and transfer archives over MCP. An installation administrator approves the exact archive, restore mode, and empty destination. The agent applies that approval and verifies the installed records, files, and access.

[Transfer service and authorizations](../packages/publication/src/publishing-transfers.ts) · [Backup record inventory](../packages/publication/src/publishing-archive.ts)

## Find and sync marketplace Knowledge

A hosted TreeSeed working group opens **Knowledge marketplace** from its Books panel. A group reader can search, review an exact release, and inspect the group's saved pins. Group editors and publishers can pin a reviewed release and sync an editable copy.

| Task | Interaction | Expected result |
| --- | --- | --- |
| Discover a release | Search from the working group's Knowledge marketplace and choose **Review release** beside an edition. | Results come from the configured catalog and link to exact releases. The review shows the citation, ordered editions, reuse terms and checksum. |
| Pin an exact release | Review the release in the destination group and choose **Pin this release**. | The saved pin identifies the release and checksum reviewed by the editor. A newer release requires its own review and explicit pin. |
| Sync a copy | Open a saved pin and choose **Sync editable copy**. | TreeSeed verifies the exact XML and imports private editions and collections into the current group. The receipt links to the new records. Repeating sync returns the same receipt. |
| Return to an earlier sync | Open **Pinned releases** and select the saved release. | A withdrawn release keeps its citation and checksum and shows **Unavailable**. An already synced copy and its local links remain readable. |

[Screen and fixture index](design-index.md#knowledge-marketplace) · [Hosted connection settings](platfolio.md#consume-an-exact-knowledge-release)

## API and MCP consumer workflows

| Workflow | Entry and steps | Outcome |
| --- | --- | --- |
| Discover public collections over HTTP | `GET /api/v1/collections` with no login. | JSON list of collection slugs and titles from the same public library. |
| Fetch an exact release over HTTP | `GET /api/v1/collections/{slug}/releases/{release}`. | JSON with the release ID, title, ordered edition manifest, and Markdown. Unknown or withdrawn releases return 404. |
| Read an exact release from an MCP client | Connect at `/mcp`, then read `treeseed://collections/{slug}/releases/{release}`. | The same public release payload as HTTP. The profile publishes one resource template and zero MCP tools. |

Workspace changes use signed-in browser forms. The standalone JSON API and MCP surfaces expose public reads. [OpenAPI catalog](openapi.yaml) · [MCP catalog](mcp.yaml)

## Installation and extension workflows

These are operator and developer journeys through the CLI and Compose stack.

| Workflow | Entry and result |
| --- | --- |
| Run or stop a local installation | Start the Compose stack. The app applies migrations at startup and exposes readiness once the selected profile is serving. PostgreSQL stores the application and identity databases, Keycloak supplies the realm, and Mailpit catches local email. Stopping the services preserves the named volumes. |
| Host or upgrade a standalone installation | Supply the reviewed application image, Compose and configuration mappings, an isolated database, and an OIDC realm. On restart, `trsd serve` validates the selected build, applies pending migrations, then serves `/readyz` and the application. An operator can also run `trsd migrate` independently. |
| Create and select a profile | Install the TreeSeed package. Run `trsd init` to create the publication-based profile, list profiles with `trsd profile list`, and select a profile with `--profile` or `TREESEED_PROFILE` when needed. |
| Inspect or change the selected plugins | Use `trsd plugin list`, `inspect`, or `check` to examine metadata and validate the lock. Use `add`, `update`, or `remove` to change YAML configuration and npm to manage package versions. |
| Build and run a derivative | Register the derivative's Cordis components in its profile. Run `trsd plugin build` to resolve the lock, `trsd build` to build the web output, and `trsd serve` to launch it. A selected plugin can add CLI commands directly under `trsd`, plus catalog-bound pages and operations. |

[Local startup](../README.md#run-the-publishing-application) · [Hosting guide](platfolio.md) · [SDK and CLI guide](../packages/sdk/README.md) · [CLI catalog](../apps/cli/src/catalog.ts)

## Operational boundaries and evidence

The page catalog names each actor, entry, action, result, and browser or machine binding. Its desktop and compact references cover the point where the user chooses what to do next, including denials, conflicts, and recovery. [Page and interaction specs](design-index.md#page-catalog) · [Responsive state catalog](mockups/README.md)

| Acceptance journey | Start and authority | Review checkpoint |
| --- | --- | --- |
| First verified access | A realm operator provisions a fictional account. The person opens a protected page from a new browser. | Provider verification appears before private content. A verified sign-in opens the workspace. A consumed reset link offers the provider recovery path. |
| Maintain sign-in details | A signed-in participant changes a username, email, or password. A separate browser tests the new credential. | A conflicting username, mismatched passwords, an incorrect verification code, a resend wait, and an expired code each lead to the proper recovery action. The successful receipt agrees with the next sign-in. |
| Author against concurrent changes | Two browser sessions begin from the same saved edition. One saves first, and the other tries the old base. | The stale submission returns 409. The newer edition remains the head, and exact older reads and comparisons still work. |
| Confirm and then remove access | An administrator grants a reader access. The reader opens a private exact edition and a paged search. The administrator removes access. | The earlier exact address and group-scoped continuation stop disclosing content. The account and public library remain usable. |
| Distribute and withdraw exact editions | A publisher stages an ordered subset, publishes twice, and withdraws the latest release. | Invalid order and expired reviews cannot publish. The current address closes after withdrawal, while the earlier active exact address and file still agree. |
| Transfer and recover | An editor reviews a document import. An administrator takes a backup and restores it into a dedicated empty destination. | Invalid, expired, and mismatched reviews leave the destination untouched. A failed backup keeps the most recent completed file available. Recovery and test-copy each produce a mode-specific receipt. |
| Review branding before switching it | Two administrator sessions begin at the same revision. One saves a logo while the other prepares a favicon. | The stale write retains the selected file and offers a review. Refreshing allows an explicit retry. The saved favicon and removal receipts show the expected asset precedence. |

- Standalone access starts with a provisioned identity and an administrator’s working-group grant. Its controls create groups, books, and collections, save editions, and publish or withdraw releases. Group, book, and collection management stops at those operations, and exact release history appears on the authorized collection workspace page.
- The disposable audit exercised sign-in, bad credentials, password reset by email, group access and denied actions, linked editions, comparison, review, publication, exact public reads, Markdown, HTTP and MCP, and withdrawal. The in-app account and branding workflows use the dedicated browser audit against a disposable realm.

[Browser audit and assertions](../tests/publishing/standalone.test.mts) · [Responsive references](mockups/README.md)


## Recover workspace sign-in access

A workspace administrator opens a recovery case between two verified participant records. Each participant opens **Account → Sign-in access and recovery** and verifies the recorded identity through the configured provider. The administrator reviews both current proofs, checks the effect on group access, workspace administration, and sign-in methods, and records the reason to keep the two accounts separate. Existing permissions and ownership stay attached to their records.

## Administer identity brokers

The installation operator provisions an OIDC identity provider in Keycloak. Set `TREESEED_OIDC_BROKERS` to a YAML map keyed by provider ID. Each entry takes the canonical HTTPS `issuer`, `clientId`, `credentialRef`, `label`, and optionally the Keycloak provider `alias`. Keep the provider secret in Keycloak. Configure Keycloak to emit the trusted provider ID as the `treeseed_provider` ID-token claim for broker-issued sessions. Restrict the claim’s source to an administrator-managed mapper so participants cannot set it. Leave the claim absent for local accounts. Register `/auth/identity/callback` for both sign-in and post-logout redirects on the TreeSeed client. Use an isolated broker flow that requires proof before linking an account.

A workspace administrator opens **Sign-in access and recovery**, saves the provisioned reference, and tests the exact revision through the broker. After a successful test, the administrator verifies and enables it. Participants can explicitly link an enabled provider and then use it as a sign-in method. Disabling a broker removes it from sign-in options. Broker sign-in uses the linked account’s existing access.

## Invite someone to a working group

Open **Manage invitations** in the group as a workspace administrator. Select a role and send an invitation to a verified email address. The delivery worker provisions a new account and sends its setup link through Keycloak. For an existing verified account, TreeSeed delivers the invitation through SMTP when configured. The administrator can also share the invitation link listed in the group. Configure `TREESEED_INVITATION_SMTP_URL` and `TREESEED_INVITATION_MAIL_FROM` for hosted delivery, or use the installation’s account mail settings. The intended recipient signs in and accepts the displayed role. The administrator can retry delivery failures or cancel pending invitations. Invitations expire after 48 hours and preserve any previously assigned role.

## Save and recover Historical knowledge

Use **Import and export → Backup and restore** to queue an installation backup. The Historical knowledge worker resolves the workspace snapshot through Cordis, saves its XML and checksum, and exposes the completed artifact in the transfer history. Restore the saved XML through the existing review flow in a fresh installation. The archive includes publishing records, group grants, and saved publication artifacts. Identity credentials, open invitations, and browser sessions belong to the running installation.
