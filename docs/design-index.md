# TreeSeed design index

[Workflow inventory](workflows.md) · [Visual system](design.md) · [Responsive artwork](mockups/README.md) · [Sitemap](sitemap.yaml) · [OpenAPI](openapi.yaml) · [MCP](mcp.yaml)

This catalog specifies the standalone `publication` profile. It covers the Astro routes, native browser handlers, provider screens, and machine interfaces. Each page identifies the actor, starting state, next action, and visible evidence. The operation IDs below refer to the owning catalog. Browser actions use the same operation registry where they have a catalog ID. Provider screens belong to the bundled Keycloak theme.

## Workflow map

| Journey | Screen sequence | Completion evidence |
| --- | --- | --- |
| [Provision, sign in, or recover](workflows.md#identity-and-first-access) | [Provider sign-in](#sign-in-and-provider-actions) → [Workspace](#workspace). A signed-out public reader can stay in the library. | The verified account owns a session. The protected destination is available only after its normal access checks. |
| [Manage credentials](workflows.md#manage-an-existing-account) | [Account](#account) → protected sign-in verification → editor or email challenge → save receipt. | The account shows the verified value, or a provider recovery action explains how to retry. |
| [Manage publishing access](workflows.md#workspace-and-working-groups) | [Workspace](#workspace) → [Working group](#working-group) → create group or grant, change, or remove a role. | The roster and workspace reflect access. Deep links continue to enforce the new scope. |
| [Delegate and revoke agent access](#agent-access) | Working group → People → review a pending request, then allow or deny it. Revoke active access from the same tab. | MCP reads use the authorized exact edition and fail after revocation or loss of sponsor access. |
| [Find, write, and compare](workflows.md#books-and-editions) | [Search books](#workspace-search) or [Working group](#working-group) → [Book](#book) → exact edition, comparison, or new revision. | A saved revision has a distinct exact ID. A prior citation still opens its original text. |
| [Publish and withdraw](workflows.md#collections-and-publication) | [Working group](#working-group) → [Collection](#collection) → [Preview release](#release-review) → [Public reader](#public-reader) or withdraw from history. | The release keeps reviewed edition IDs and order. Active earlier releases retain their exact addresses. |
| [Discover, read, and distribute](workflows.md#public-discovery-reading-citation-and-export) | [Public library](#public-library) → [Public reader](#public-reader) → exact citation, Markdown, XML, [HTTP or MCP](#machine-consumers). | The chosen exact manifest and file agree. Access to an unavailable release ends across its surfaces. |
| [Trade files and recover](workflows.md#import-xml-export-backup-and-restore) | [Import and export](#transfers) → [Transfer review](#transfer-review-and-receipt), [Saved snapshot](#saved-snapshot), or [Backup and restore](#backup-and-restore). | A review records what will transfer. A saved file or receipt identifies the exact snapshot and checksum. |
| [Manage branding and notice preferences](workflows.md#manage-an-existing-account) | [Account](#account), [Notices](#notices), and [Workspace branding](#workspace-branding). | A saved topic selection affects the feed. A saved brand revision determines which assets the shell serves. |

## Page catalog

### Search and exact reading

| Entry | Contract | Acceptance |
| --- | --- | --- |
| Public home `/` | `library` accepts `q` and a scoped `cursor`. | Search published collection titles and book passages in current public releases. A matched passage opens the exact release at the section. The home without a query lists published collections. |
| Workspace home `/work` | `workspace` opens `/work/search` with the query and selected scope. | Both homes use the same search control. Workspace search can include both libraries or narrow to workspace or public books. |
| Workspace search `/work/search` | `publishingSearch` accepts `q`, `scope`, `versions`, `group`, and `cursor`. The existing default is workspace search. | Results show the matching edition, its latest, earlier, or published status, and the matching passage when available. Workspace version and group filters apply before paging. A cursor is bound to the query, filters and current authorization. |
| Workspace reader `/work/books/{book}?edition=…` | `publishingBook` accepts exact `edition` and existing `compare` addresses. | Choose an edition and navigate directly to a named section. Full screen keeps reading controls and section navigation available. Copied citations point to exact private editions and remain subject to group access. |
| Public reader `/read/{slug}/{release}` | `exactRelease` and `currentRelease` use the same reader. | Readers can open the current or an earlier available release and cite the release, book, or section. The copy action uses the exact release even on a current link. Withdrawal makes the exact address and the associated public citations unavailable. |
| MCP | `searchKnowledge`, `resolvePublicRelease`, and `getReleasePassage`. | Public discovery is anonymous. Workspace search requires an enrolled agent and active reusable grants to exact editions. A single-use grant continues to be used through `getAgentEdition`. The public passage result includes rendered section text, publication date, and the canonical citation. |

Section anchors use the existing reader-generated names, prefixed by the exact edition. Earlier public releases stay addressable through the release selector. Workspace editions carry saved version status. Draft discovery follows the private draft workflow.

Public MCP results supply the collection slug, exact release, edition, and optional section key for `getReleasePassage`. Workspace MCP results supply the working group, exact edition, and grant for `getAgentEdition`. These fields let clients pass the search result directly to the corresponding read tool.

### Saved references and homepage collections

| Entry | Contract | Acceptance |
| --- | --- | --- |
| Reader → Saved references | `publishingSavedReferences` and `changePublishingSavedReference` at `/work/research`. | A signed-in reader saves the current book or named section in one click and can reopen or remove it from a private list. Exact release and edition locators survive new publications. After access loss or withdrawal the list shows an unavailable item with a remove action. |
| Agent → sponsor’s saved references | MCP `saveResearchReference` uses the exact keys returned by discovery. | An enrolled agent saves an exact public edition or section for its registered sponsor. For private material use the exact edition and an active reusable grant. One-time grants retain their original read behavior. Both channels deduplicate equivalent locators. |
| Workspace settings → public home | `saveHomepageCollections` posts `revision` and checked `collection` slugs in display order to `/work/branding`. `library` supports `browse=all`. | Administrators can check, uncheck, and reorder choices with drag handles or arrow keys. Saving an empty selection shows no featured cards. Upgraded sites retain the ordinary catalog until configured. Unavailable releases never appear on home. The complete public catalog and search stay available. A stale revision needs review. |

[Browser acceptance](../tests/publishing/discovery.test.mts) · [Agent acceptance](../tests/publishing/agent-access.test.mts)

### Public library

`GET /` · Anonymous or signed in · `library`

Show the collection grid in title order. Display an initial empty state and a no-match state with **Clear search**. Search collection titles and book passages in current public releases. The query and continuation are bound together. Show up to 20 entries per page. After a withdrawal, discovery omits a collection whose latest release is unavailable. The JSON listing uses `listPublishedCollections`.

| State | Start and action | Check |
| --- | --- | --- |
| Empty or populated library | Visit before or after the first release. | Workspace entry or collection card leads to the correct surface. |
| No matches | Search beyond the visible titles. | Keep the query and offer Clear search. |
| Long catalog and continuation | Search a fixture with 21 published matching titles. | The second page contains the final title. Its cursor fails under a different query with HTTP 400. |

[Library and reader artwork](mockups/README.md#discover-read-and-publish) · [Library behavior and cursor fixture](../tests/publishing/page-states.test.mts)

### Public reader

`GET /read/{slug}` and `GET /read/{slug}/{release}` · Anonymous · `currentRelease`, `exactRelease`

The current address resolves the latest release. The exact address resolves one saved release. The reader displays section navigation, full-screen controls, copyable citations, available release versions, and separate Markdown and XML downloads. Related links inside the release point to included exact editions. External reader mode first checks availability, then hands the visit to the configured origin with the path and query intact.

| State | Start and action | Check |
| --- | --- | --- |
| Current release and pinned earlier release | Open the same title from its library card and an older saved link after another publication. | The two addresses can show different edition sets. The earlier release keeps its original wording, order, and downloads. |
| Linked long-form release | Follow an included related-book link. | The anchor stays inside the release. Unselected targets have no public related link. |
| Withdrawn or unavailable | Visit the withdrawn exact address and the current address when the newest release is withdrawn. | Both return 404. A still-active earlier exact address remains readable. |

[Reader artwork](mockups/README.md#discover-read-and-publish) · [Public downloads and withdrawal](../tests/publishing/standalone.test.mts)

### Sign-in and provider actions

`GET /auth/sign-in`, `GET /auth/callback`, `POST /auth/sign-out` · Bundled Keycloak realm and TreeSeed browser session

Record which origin owns each screen in reviews. TreeSeed starts the flow and validates the callback. The provider presents the username/password, email verification, password setup or reset forms, and action result. A signed-out visitor entering the private workspace sees the provider before protected content. Account reauthentication uses its own verified continuation to the credential editor. A successful sign-out returns to the public surface.

| State | Start and action | Check |
| --- | --- | --- |
| Initial sign-in and invalid credentials | Open the provider from TreeSeed. Submit an invalid password. | The branded form remains reachable, with a retry and password reset link. |
| Forgotten password | Enter the account email, open the delivered link, and submit a new password. | Confirm the branded sent and password form states. The new password completes a subsequent sign-in. |
| Protected credential change | Start a protected edit after the recent-authentication window. | The in-app prompt leads to the provider and successful proof returns to the intended editor. |
| Required verification and invalid action | Sign in as an unverified fixture or reopen a consumed provider action. | The provider asks for proof or shows the branded recovery message. No workspace state is granted by an invalid action. |

[Account and provider artwork](mockups/README.md#sign-in-manage-an-account-and-brand-the-workspace) · [Keycloak templates](../config/keycloak/themes/treeseed/login/) · [Publishing acceptance](../tests/publishing/standalone.test.mts)

### Workspace

`GET /work` · Signed-in participant · `workspace`

The first panel lists visible working groups and their roles. The second lists visible collections. An installation administrator can create a group through `createPublishingGroup`. A participant without grants has an empty, usable workspace and can still manage their account. The compact menu carries the same workspace destinations as the desktop rail.

| State | Start and action | Check |
| --- | --- | --- |
| Empty administrator | Open a fresh installation as its administrator. | Group creation is visible and the library link is usable. |
| No group grants | Sign in with a provisioned account before assignment. | The workspace gives empty guidance without showing another group's data. |
| Assigned workspace | Reopen after the group grant and edition creation. | Links open the correct group and collection. |
| Duplicate group | Attempt to create an existing name. | HTTP 409, with a workspace return and the original group intact. |

[Workspace artwork](mockups/README.md#work-as-a-group-and-edit-books) · [Group creation fixture](../tests/publishing/page-states.test.mts)

### Working group

`GET /work/groups/{group}` · Group reader, editor, publisher, or installation administrator · `publishingGroup`

Books remains the default working-group tab. Editors and publishers can save books and create collections. People shows the roster, invitations and sponsored agent access. The installation administrator can grant or remove a person's role using a verified email with `setPublishingGroupMember`.

### Agent access

The People tab at `/work/groups/{group}?tab=people` shows requests and grants for the signed-in sponsor. An agent's continuation opens `?tab=people&request={requestId}` on that group. Each request identifies the agent, exact book and edition, reason, and whether access can be used once. The sponsor selects an expiry, grants or denies the request, or revokes active access with a reason. An administrator or member with read access may sponsor read access. The application uses the agent's name and book details in the tab.

| State | Starting data and action | Acceptance |
| --- | --- | --- |
| Pending | An enrolled agent requests `knowledge:read` for an exact edition and shares the continuation. | The sponsor can review the correct edition. Other users cannot open or decide the request. |
| Approved | Sponsor selects the expiry and grants access. | Only the enrolled agent can read the pinned edition. An identical retry of a one-use read returns that edition while approval remains valid. |
| Denied or stale | Sponsor denies the request or submits an old decision. | A denial gives the agent no grant. An old form returns a conflict and links back to People. |
| Revoked | Sponsor revokes the grant. | The next protected call fails, including a retry. An expired grant or loss of sponsor membership also ends access. |

The browser submits `changePublishingAgentAccess` to `POST /work/groups/{group}/agent-access`. The cookie session, origin, CSRF token, expected revision and request key bind the decision. The stock installation starts with no enrolled agents. Each enrolled service identity is bound to a named agent and one sponsor by the installation configuration.

[Agent access fixture](../tests/publishing/agent-access.test.mts) · [Enrollment and transport](architecture.md#standalone-agent-access)

| State | Start and action | Check |
| --- | --- | --- |
| Empty group and reader group | Compare an empty group as administrator with a populated group as assigned reader. | The reader sees books and exports. Editing and group administration controls are absent. |
| Editor and administrator | Open with an editor grant and again as administrator. | Editors can author and create collections. Only the administrator sees the grant form. |
| Unknown address or unassigned group | Submit an address without a provisioned account, or open a group without a grant. | The grant is refused until sign-in. The group URL returns 404 for the unassigned account. |

[Group artwork](mockups/README.md#work-as-a-group-and-edit-books) · [Access contracts](sitemap.yaml) · [Role fixture](../tests/publishing/page-states.test.mts)

### Workspace search

`GET /work/search` · Signed-in participant · `publishingSearch`

Search titles and saved Markdown over editions in visible groups. Filter to a visible group or leave all visible groups selected. Each result shows group and edition and opens the exact private edition. Pages contain up to 20 rows. The cursor is scoped to the actor, selected groups and roles, and current search. Changing access can make a previously valid continuation unavailable.

| State | Start and action | Check |
| --- | --- | --- |
| Scoped match and empty result | Use the same group with matching and nonmatching queries. | Results reveal only permitted exact editions. Empty search has distinct guidance. |
| Continuation | Open a scoped search with 21 matching books. | The second page retains the active query and scope. |
| Group access removed | Reopen the old group-scoped continuation after revocation. | HTTP 404 without group content. |

[Search artwork](mockups/README.md#work-as-a-group-and-edit-books) · [Search and revoked-access fixture](../tests/publishing/page-states.test.mts)

### Private book draft

| Entry and authority | Contract | Acceptance |
| --- | --- | --- |
| Group Books or an exact edition, group editor | `createPublishingDraft` at `POST /work/drafts`. Book and exact base are paired when revising. | A new book starts in its outline. The working group and workspace offer resume links for drafts you can edit. |
| Private outline and writing, owner | `publishingDraft` and `changePublishingDraft` at `/work/drafts/{draft}`. Submit the expected revision and JSON-encoded ordered outline with `save`, or `finish` with the preview revision. | Chapters and sections have stable IDs. Drag and keyboard reorder preserve section text and planning notes. Use the same Markdown editor for notes and section text. Conflict leaves the draft intact and points to the current edition for manual reconciliation. |
| Preview, owner | `publishingDraftPreview` at `/work/drafts/{draft}/preview?revision=…`. | Preview is private, uses the book reader, and omits planning notes. Saving that revision atomically creates one exact edition, and a retry returns the same edition. |
| Draft access, owner and enrolled agent | Browser `changePublishingDraft` accepts `grant` or `revoke` for a named enrolled agent. MCP exposes `listBookDrafts`, `getBookDraft`, `saveBookDraft`, `previewBookDraft`, and `saveBookDraftEdition`. | The owner grants 24 hours of access to one draft. MCP checks the grant and sponsor editor role on every request. A group reader, another editor, and an ungranted agent cannot see the draft. Saving an edition does not publish it. |

Generated Markdown carries stable chapter and section anchors through existing edition readers, exact URLs, and transfers. Earlier editions and their addresses remain intact. Draft-only notes are stored separately from edition content and follow the owner’s sections when that owner revises the saved edition.

### Sources and section media

| Entry | Authority and contract | Acceptance |
| --- | --- | --- |
| `/work/groups/{group}/sources`, `/work/groups/{group}/sources/{source}` | Group members read sources. Editors register a website, uploaded file, or exact group book. Editors add, edit, or remove pinned passages. | Source details shows clickable uses grouped by book and edition, and by the owner’s drafts. A separate passage link opens its exact location. A removed source or passage disappears from selection. Existing inserts keep the version already cited. |
| `/work/groups/{group}/media` | Group members browse files. Editors upload and organize files into named folders. | Search by name or filename, filter images, video and downloads, sort, preview, create or rename a folder, and move files. Raster images, PDF, plain text, MP4, and WebM are accepted. Images require a description. |
| Section editor, owner | Existing `changePublishingDraft` saves ordered Markdown with managed links. Each placement has a stable ID, exact file revision or exact source and passage revisions, and display details. | Insert at the writing position. Select an inserted item to edit its details, replace it in place, or remove it. Preview and edition readers render the same placement. Existing ordinary Markdown links remain ordinary links. |
| Named agent over MCP | `getDraftEvidence`, `saveDraftEvidence`, `changeDraftSectionEvidence`. Draft grant must explicitly include evidence access. | Agent can browse and capture supporting records in the working group, then modify placements in the exact private draft with its expected revision. Revocation ends access on the next call. A grant without this option cannot introduce or change managed items. |
| Protected delivery | `publishing-evidence-list` and `publishing-evidence-change` at `/work/groups/{group}/evidence`. `publishing-evidence-file` at `/work/media/{revision}` and `publishing-evidence-public-file` at `/read/{slug}/{release}/media/{revision}`. | Private delivery checks group access. Public delivery requires an exact available release containing the file and explicit sharing permission. Private excerpts and original files cited as evidence stay inside their group. |

Site links are recorded without fetching external content. Draft and edition citations pin revisions before rendering. The publishing release review will surface any inaccessible evidence in Phase 4.

### Editorial and evidence review

| Entry | Authority and contract | Acceptance |
| --- | --- | --- |
| Exact book edition and its Review tab | `/work/books/{book}/review?edition=…` opens one immutable candidate through `publishingEditorialReview`. Editors can assign or reassign a working-group member while a review is open. The review uses the candidate’s exact parent edition for comparison. | Open the same review from the reader, workspace, or Notices. The review includes section links and pinned references. No assignment is needed to read an edition with existing book access. |
| Section findings and decision | The assigned human reviewer records a section finding, optionally with a quote that occurs in that exact section. They can request revision with a note, or approve the edition with an optional note. `changePublishingEditorialReview` uses the expected review revision to protect against stale writes. | Findings show the author and exact section. A final decision remains with its edition. After revising, the requester sends the new edition for a fresh review. |
| Publisher status | The book and collection preview show the status of each selected edition. Editorial review is optional for human publishers. | An approval on an earlier edition does not approve a new one. Human publishers still confirm the exact release preview. |
| Workspace and Notices | Open review tasks are visible to the assigned reviewer. Revision requests are visible to the requester until a later edition is sent for review. The existing Action required email rules cover those events. | Alerts follow all-book or selected-book rules and real-time, daily or weekly delivery. Pending email delivery checks the task, group access, current rule and verified primary address again. |
| Named agent over MCP | `getEditorialReview` reads the assigned candidate and baseline with their pinned evidence. `recordEditorialFindings` attaches one or more findings to the candidate’s exact sections. The current reviewer can give a named sponsored agent 24-hour access and revoke it. Reassignment revokes existing review grants. | A grant applies to this edition and its baseline. The current reviewer’s group access is checked on each call. A same-payload retry returns the original receipt and a changed payload conflicts. Agents can contribute a recheck while their grant is active. All decisions require the assigned human reviewer. |

The reviewed Explorer workflow is **Editorial and evidence review**, including the assignment, reader and findings, revision request, revised edition, and approval states. Review findings, discussion, and decisions are private working-group records and are separate from public release contents.

### Book

`GET /work/books/{book}` · Scoped reader or editor · `publishingBook`, `savePublishingEdition`

Default to the latest edition. Selecting `?edition=` pins the reader. The comparison binds the selected edition and `compare` to this book. Revise edition opens a private outline based on the selected edition. The draft keeps the existing related-edition link when saved. The historical reader stays available while authorized. A stale base is rejected before creating a revision. Reopen the latest edition and reconcile changes before submitting again.

| State | Start and action | Check |
| --- | --- | --- |
| Create, revise, or link | Open a group or latest editable book. Select an exact related edition. | A new save produces a fresh exact edition. The link remains pinned after the target book changes. |
| Exact private edition | Visit as a reader, including a long book with several headings and varied blocks. | The same readable text and anchors fit both widths, with no editor controls. |
| Compare | Compare different editions in both directions and compare two identical texts. | Added and removed sections invert when the base and candidate swap. Identical text has its own message. |
| Stale or access removed | Send a stale base, or revisit a saved exact path after revocation. | HTTP 409 or 404, respectively. No revision is written from the stale request. |

[Edition artwork](mockups/README.md#work-as-a-group-and-edit-books) · [Edition behavior](../tests/publishing/page-states.test.mts)

### Collection

`GET /work/collections/{id}` · Scoped reader, editor, publisher, or administrator · `publishingCollection`

Group editors can create the collection and supply a unique public slug. Editors and publishers can assemble a private proposal. The publish role is required to open its release preview. Other group members can inspect release history. Published entries link to exact releases. Withdrawn entries show their status in history without a public link. A withdrawal applies to the selected release only.

| State | Start and action | Check |
| --- | --- | --- |
| Empty history and ordered selection | Open a fresh collection as a publisher. Add, reorder and save exact editions. | Unselected editions stay out of the review. Readers can view published release history. |
| Several releases or mixed history | Publish twice and withdraw the most recent one. | Both entries remain in history. Only the still-readable release has a live exact link. |
| Slug already taken | Create a second collection with the same slug. | HTTP 409. The original address remains assigned. |

[Collection artwork](mockups/README.md#discover-read-and-publish) · [Collection fixture](../tests/publishing/page-states.test.mts)

### Private collection proposal

| Entry | Authority and contract | Acceptance |
| --- | --- | --- |
| Build a release | `publishingCollection` shows the builder to group editors and publishers. Native `publishing-proposal-data` and `publishing-proposal-change` use `/work/collections/{id}/proposal-data`. Requests are session scoped and writes require the application origin. | Start with the current available release order or the imported order for a never-published collection. Search exact editions, add or replace one book at a time, and reorder with drag or arrow keys. Save a private note with the exact ordered selection. |
| Save and validate | One shared private proposal per collection. Saves use the expected proposal revision and exact base release including withdrawal state. An explicit update to the latest base keeps the selection. | A blocker prevents a save or preview. Blockers cover empty or duplicate books, unavailable editions, missing pinned evidence, and stale data. Warnings identify omitted related editions and evidence that stays private. |
| Preview | `previewPublishingCollection` accepts the saved proposal revision. It validates the saved order again and stages the existing exact reader preview for a publisher. | Preview order matches the saved revision. Editing the proposal or changing its release base makes an unconfirmed preview stale. Successful release-confirmation retries return the same exact release. Existing direct edition submissions keep their separate contract. |
| Agents | `findCollectionEditions`, `validateCollectionManifest`, and `saveCollectionProposal` require an explicit named 24-hour collection grant from a current group editor or publisher. | Search returns edition metadata and private proposal state for that collection. An agent save has a request identifier and retries return its receipt. Revocation and sponsor role loss end access. Agents cannot preview or publish through this grant. |

The **Assemble a collection for release** Explorer workflow covers selecting, reordering, warning review, and reopening a saved proposal. Proposals appear only in authorized workspace and MCP requests.

### Exact release review and approval

| Entry | Authority and contract | Acceptance |
| --- | --- | --- |
| Stage a human preview | `POST /work/collections/{id}/preview` · `previewPublishingCollection` · Publisher. Staging pins the ordered exact editions and the public reader projection. | The preview displays the public manuscript, permitted files, citations, and excerpts. It lists omissions and offers the same Markdown and XML bytes as the eventual public release. Editorial approval stays optional. |
| Exact review and decision | `GET\|POST /work/collections/{id}/reviews/{review}` · `publishingReleaseReview`, `changePublishingReleaseApproval`. The author of a human preview can reopen it. A current publisher can open a requested agent preview and approve or decline its displayed digest. | Requests appear on the collection’s Build a release tab. A decision applies to that named agent and exact preview only. Expired or changed previews explain how to start again. |
| Private review artifacts | `publishing-review-file` serves `/work/collections/{id}/reviews/{review}/{asset}`. `publishing-review-media` serves `/work/collections/{id}/reviews/{review}/media/{revision}`. | The workspace checks authorization to see the exact preview before returning a frozen download or pinned file. Public addresses become live after confirmation. |
| Human confirmation | `POST /work/collections/{id}/publish` · `publishPublishingCollection` · Publisher. The exact staged preview is confirmed by its author. | Project and approval checks run in the commit transaction. An unconfirmed review created under older preview rules must be opened afresh. A successful confirmation returns the exact public address and retries return that address. |
| Agent staging and decision | `stageReleasePreview`, `requestReleaseApproval`, `getApprovalStatus` · Named agent with current collection proposal access. Staging retries use a request identifier. | The agent gets the exact private review address, digest, expiration, edition order, warnings, and public artifact metadata. Staging and requesting approval leave the public collection unchanged. |
| Agent publication and readback | `publishApprovedRelease` · The same named agent submits the approved digest. The collection grant, current human publisher authority, saved proposal revision and release base, expiry, and public content are checked before commit. | Approval is human-only and preview-specific. A changed payload or a wrong digest cannot publish. A successful retry returns the original release address while the grant is active. `verifyPublishedArtifacts` checks the published downloads and files and reports whether this release is current. The existing exact release resource remains the public readback. |

New releases store the public evidence snapshot and pin media by revision and digest. Private file links, captions, and unpublished excerpts stay out of that snapshot. Existing manuscript labels still appear as plain text. Exact releases already published continue through their existing compatibility path. The preview expires after 30 minutes.

[Review artwork](mockups/README.md#discover-read-and-publish) · [Release service](../packages/publication/src/releases.ts)

### Correct, supersede, or withdraw

The collection’s Published releases tab is the entry point. A working-group publisher chooses an action for an exact release. The review shows the affected release, books and shared files, the scope of public unavailability, what happens to the current collection link, and how other releases are affected. Reasons are private. A correction notice has its own public text.

| Entry | Authority and contract | Acceptance |
| --- | --- | --- |
| Choose and stage an exact change | `GET\|POST /work/collections/{id}/releases/{release}/change` · `publishingReleaseChange`, `stagePublishingReleaseChange`. Human publisher. | A correction notice leaves the original exact content and downloads intact. A successor uses a saved proposal and the same public projection as publication preview. Withdrawal uses the existing unavailability rules for the exact release, files, and data. The previous withdrawal endpoint opens this review. |
| Confirm or decide | `GET\|POST /work/collections/{id}/changes/{review}` · `publishingReleaseChangeReview`, `confirmPublishingReleaseChange`. Human publisher. | The preview displays the exact change and requires explicit confirmation, or approval or decline for a named agent. A decision binds the collection, affected exact release, action, reason, impact, public correction text or successor preview, and expiry. An agent decision does not apply the change. |
| Private successor artifacts | `publishing-change-file` at `/work/collections/{id}/changes/{review}/{asset}` and `publishing-change-media` at `/work/collections/{id}/changes/{review}/media/{revision}`. | The same authorization as the review protects the proposed release’s Markdown, XML, and shared media. After publication the successor has a new exact public address and becomes current. The original release shows a link to its successor while the successor is available. |
| Request and verify over MCP | `inspectReleaseImpact`, `requestReleaseDisposition`, `getReleaseDispositionStatus`, `applyReleaseDisposition`. Named agent with an active collection proposal grant. | Inspect, request the exact change, and verify that an authorized publisher has approved it before applying. Reviews expire after 30 minutes. Changed impact, a changed successor proposal or artifact, withdrawn target, revoked grant, or loss of the approver’s publishing access requires a fresh authorized review. Exact retries return the same receipt. |
| Read after a change | Exact browser reader and `getPublishedRelease` over public HTTP and MCP. | Available original content and its immutable downloads stay at the original address. Optional public correction metadata describes notices and successor availability. If the latest release is withdrawn, its current route and discovery entry close. An earlier available release keeps its exact link. A withdrawn release returns 404 on every public content surface. |

The Historical knowledge archive carries applied release dispositions with the exact release and successor addresses, private reason, public notice, and recorded impact. Restore checks the two releases belong to the same collection and recreates read-only history. Pending changes, requests, and credentials are excluded.

[Review artwork](mockups/README.md#discover-read-and-publish) · [Browser catalog](../apps/web/specs/sitemap.yaml) · [HTTP catalog](../apps/api/specs/openapi.yaml) · [MCP catalog](../apps/mcp/specs/mcp.yaml)

### Account

`GET /work/account` · Signed-in participant

The account workflow redesign keeps Profile as the default and puts Emails, Password, and Notifications at `?tab=emails`, `?tab=password`, and `?tab=notifications`. Existing `?edit=` account and provider return links select the corresponding tab. The workspace header provides a named Account icon on wide and narrow screens. Keyboard users can move through the same links, including the collapsed rail.

Profile shows the display name and sign-in username. Emails lists the provider primary address and verified secondary addresses. Adding an address uses the eight-digit challenge. Promoting a verified secondary requires recent authentication, changes the primary on the provider, and leaves the previous primary available as a secondary. Removal applies to secondary addresses. The Password tab uses existing provider proof, recovery, and masked input. Notifications keeps inbox topic preferences separate from email rules.

| State | Start and action | Check |
| --- | --- | --- |
| Account details and editors | Open Account and select each credential action. | Current details remain readable and the editor names the field being changed. |
| Credential saved | Save each credential and reopen the session or account. | The receipt and recorded details identify the completed change. |
| Username or password validation | Use a conflicting username or mismatched passwords. | The editor stays open and explains how to correct the input. |
| Email challenge | Request a code, attempt a resend during the wait, and try an incorrect code. | The code input and correction route remain available. |
| Expired email code | Let the current challenge expire and submit. | The editor offers a new code and the saved address stays unchanged. |
| Provider problem | Verification or write cannot be completed. | The account view offers the available retry, fresh proof, or recovery path for that condition. |
| Email rules | Open Notifications as a signed-in account. Add a rule for all accessible books or select books, set a frequency, then reopen it. | A new account starts with no email subscriptions. Book updates are queued when a newly selected exact edition is published. The worker checks current access, rule scope, and the verified primary address before sending. Action-required rules are ready for review assignment events. |

[Account artwork](mockups/README.md#sign-in-manage-an-account-and-brand-the-workspace) · [Credential fixture](../tests/publishing/account.test.mts) · [Account browser handlers](../apps/web/src/publishing/account.ts)

### Notices

`GET|POST /work/account/notices` · Signed-in participant · `publishingNotices`, `markPublishingNoticeRead`

Show publication and withdrawal events scoped by current group access and the participant's enabled topics. An exact event can be marked read. Unread view hides read items. The participant changes topics in Account and sees a save receipt there.

| State | Start and action | Check |
| --- | --- | --- |
| Unread and caught up | Publish a release and mark its notice read. | Unread filter omits that event. |
| All events and filtered topics | Publish and withdraw from an assigned group, then disable withdrawals. | The feed shows the enabled topic subset. |
| Loss of group access | Revoke access and revisit the feed. | Previous scoped notices are no longer disclosed. |

[Notices artwork](mockups/README.md#sign-in-manage-an-account-and-brand-the-workspace) · [Notice browser handlers](../apps/web/src/publishing/notices.ts)

### Workspace branding

`GET /work/branding` · Installation administrator

Offer separate logo, wordmark, and favicon PNG slots, each up to 1 MiB and 2048 pixels per side. Preview the selected file before saving. A revision conflict retains the selected file and offers **Review current settings**. The header preview reflects saved assets. A standalone favicon takes precedence over the logo. The default returns as slots are removed. The Workspace settings page also manages the public home selection and order.

| State | Start and action | Check |
| --- | --- | --- |
| Defaults and unsaved file | Enter with no saved artwork, then choose a valid PNG. | The selected image and filename appear before the upload. Cancel clears the pending file. |
| Saved and removed asset | Save a logo, then remove it. | Show a receipt for each operation and use the appropriate fallback. |
| Oversized or conflicting change | Choose a file over the size bound, or save after another admin session advances the revision. | Refuse the oversized file. Retain the candidate after the conflict and permit an explicit settings refresh and retry. |
| Separate favicon | Save a favicon when a logo already exists. | The preview reports the separate favicon. |

[Branding artwork](mockups/README.md#sign-in-manage-an-account-and-brand-the-workspace) · [Branding fixture](../tests/publishing/account.test.mts)

### Knowledge marketplace

`GET|POST /work/groups/{group}/knowledge` · Signed-in group readers and editors · `publishingKnowledge`, `submitPublishingKnowledge`

The hosted Cordis profile adds **Knowledge marketplace** to the working group's Books panel. Use the existing workspace shell and panel, search, review and receipt patterns. Keep the destination group visible. Show the exact source citation, release date, ordered editions, reuse terms and SHA-256 before the editor pins anything. A pin and a sync are separate actions. Readers can review releases and open saved pins. Editors and publishers also see the actions.

| State | Starting state and action | Completion evidence |
| --- | --- | --- |
| Search | Group member opens Knowledge marketplace and searches for a book. | Results link to immutable releases. Empty and unavailable searches have a retry path. |
| Exact release review | Follow a result from search. | The source citation and edition order are visible. A reader sees the review without the pin action. |
| Saved pin | Editor chooses **Pin this release**. | The group can reopen the exact pin. **Sync editable copy** is available while the release can be read. |
| Sync receipt | Editor chooses **Sync editable copy**. | Links open the imported private books and collections. Reopening or retrying the pin retains the receipt. |
| Withdrawn pin | Source withdraws a synced release. | A new read shows **Unavailable**, with the original citation and links to the saved copy. |

[Working group artwork](mockups/README.md#work-as-a-group-and-edit-books) · [Review and receipt patterns](mockups/README.md#import-export-and-recover) · [Knowledge workflow](workflows.md#find-and-sync-marketplace-knowledge) · [Workflow viewer](mockups/knowledge-viewer.html)

### Transfers

`GET|POST /work/transfers` · Signed-in in the workspace, scoped by group for files · `publishingTransfers`, `submitPublishingTransfer`

Start with the list of visible groups. Within a group, readers can select exact editions and download XML. Editors, publishers and installation administrators can review a group import. Standalone backup and restore are installation administrator actions. Save and protect the retained export independently of the browser that created it.

| State | Start and action | Check |
| --- | --- | --- |
| No group, empty group, or populated group | Visit with no grants, then as a reader or editor in an assigned group. | No unassigned data appears. Edition controls appear when the group has editions. Only authoring roles have import controls. |
| Missing selection | Submit export with no checked editions. | Explain that exact editions must be selected. |
| Valid XML export | Select editions and download. | Retain the saved file and link its exact history and preview. |

[Transfer artwork](mockups/README.md#import-export-and-recover) · [Transfer fixture](../tests/publishing/transfers.test.mts)

### Transfer review and receipt

`GET /work/transfers?review={id}` with `POST /work/transfers` · Review owner with current permission

Show the exact editions and collection manifest. Confirm the staged checksum before creating private records. Markdown creates a book. XML can preserve linked editions and privately stage an imported collection. Markdown uploads are limited to 8 MiB. Portable publishing XML and Historical knowledge archives are limited to 64 MiB. An unconfirmed review expires after 24 hours. The confirmed receipt can be reopened and links to the resulting records.

| State | Start and action | Check |
| --- | --- | --- |
| Markdown or XML review | Stage a valid file in the selected group. | Inspect the edition list before any import writes. |
| Invalid or expired | Upload malformed XML, or open an expired review. | Show the error and preserve the destination. Stage a valid file again. |
| Checksum differs | Confirm with a checksum other than the reviewed value. | HTTP 409, with no restore or import write. |
| Import complete | Confirm a book or collection import. | The receipt links to private objects and shows the reviewed checksum. |

[Review and receipt artwork](mockups/README.md#import-export-and-recover) · [Transfer browser](../apps/web/src/publishing/transfers.ts)

### Saved snapshot

`GET /work/transfers/{exportId}/preview` and `GET /work/transfers?download={exportId}` · Current read access to export scope

Preview the scope, cutoff, and readable record counts. The download returns an attachment and ETag for the exact file. The MCP archive metadata includes the saved digest. Review snapshots stay within their working group. Installation backups and their downloads are restricted to its administrator. An unavailable export does not expose a preview or its bytes.

[Snapshot artwork](mockups/README.md#import-export-and-recover) · [Snapshot preview](../apps/web/src/pages/publishing-transfer-preview.astro)

### Backup and restore

`GET|POST /work/transfers` and `GET /work/transfers?latest=backup` · Installation administrator

A backup queues work and appears in status. The stable link follows the most recent completed backup. An unsuccessful job leaves earlier files available and **Create backup** queues another attempt. On a fresh destination, upload Historical knowledge XML, compare source and cutoff, choose **Recovery** or **Test copy**, and reopen the receipt. Review rejects a destination that already holds records.

| State | Start and action | Check |
| --- | --- | --- |
| No backup yet | Open the administrator overview before the first run. | History is empty and a direct latest address reports no completed backup. |
| Queued and creating | Pause the disposable worker and inspect both job states. | Show the current status and **Refresh backup status**. |
| Failed with retained history | Leave a failed job beside a completed backup. | The same earlier file is still the latest completed backup. Retry starts another job. |
| Restore review and mode | Open a valid archive on a fresh target. | Show source, cutoff, record counts and checksum before selecting a mode. |
| Recovery or test-copy complete | Confirm in the appropriate clean target. | Show the selected mode in the receipt and check restored exact attachments and access. |
| Destination populated | Try to review the same archive after completion. | Reject the restore and keep the existing workspace. |

[Backup and recovery artwork](mockups/README.md#import-export-and-recover) · [Recovery fixture](../tests/publishing/transfers.test.mts)

### Preserve and recover the publishing record

| Entry | Authority and outcome |
| --- | --- |
| Portable XML | `/work/transfers` keeps exact-edition exports and private imports. The portable XML extension includes referenced source, passage, and file revisions and verified bytes. Import creates private copies and remaps their links. The ordinary exact public downloads retain their format and addresses. `exportExactRelease` retains the exact working-group editions from the chosen available release. |
| Backup status | **Backup and restore** shows Queued, Creating, Ready, or Failed and the last completed file. `queueKnowledgeBackup`, `getKnowledgeBackup` and `verifyKnowledgeArchive` use the existing job and retained-file records. A failed run never changes the latest completed address. |
| Archive coverage | Historical knowledge XML retains exact editions and releases, source and passage revisions, shared and private media revisions, citation backlinks, private drafts and saved references, editorial records, collection proposals, homepage order, applied corrections and group access. File bytes are verified against their digests. Personal records and group roles use the verified destination account for the archived email. Pending owner mappings retain data privately until the account exists. Credentials, sessions, agent grants, pending approvals and deployment configuration are outside the archive. |
| Move an archive | `readKnowledgeArchive` and `uploadKnowledgeArchive` move bounded byte ranges. They are limited to a named agent with current installation preservation authority. Uploaded ranges are private, bound to the grant, checked for exact retries, and expire before an abandoned upload can be used. |
| Stage restore | `getKnowledgeRestoreDestination` identifies this installation and checks whether it is empty. `stageKnowledgeRestore` checks the exact archive digest and size, selected mode, and destination, then validates the archive under a savepoint. The request expires after 30 minutes. The administrator can also upload and restore through the existing browser flow. |
| Approve and apply | `GET\|POST /work/transfers/restore/{review}` gives a signed-in installation administrator `publishingRestoreApproval` and `decidePublishingRestore`. The decision binds the uploaded bytes, mode, destination identity and origin, and named agent grant. `getKnowledgeRestoreStatus` and `commitKnowledgeRestore` require that same grant. A changed proof, revoked scope, expired review, lost approver authority, or occupied destination blocks a new restore. An exact retry returns the same receipt. |
| Verify the result | `verifyKnowledgeRestore` checks installed references and file bytes. Recovery reopens the preserved public addresses for available releases. Test copy restricts restored content to the destination administrator, including discovery, download, public HTTP and MCP. Existing sign-in configuration and addresses remain destination settings. |

[Transfer and recovery artwork](mockups/README.md#import-export-and-recover) · [Browser catalog](../apps/web/specs/sitemap.yaml) · [HTTP catalog](../apps/api/specs/openapi.yaml) · [MCP catalog](../apps/mcp/specs/mcp.yaml)

## Browser action bindings

These endpoints transition a page or return browser data. The preceding page states supply their visual references. JSON, redirects, and downloads use their wire or protocol checks.

| Entry | Binding | Browser or wire result |
| --- | --- | --- |
| `POST /work/groups` | `createPublishingGroup` | Redirect to Workspace or show invalid input or duplicate name. |
| `POST /work/groups/{group}/members` | `setPublishingGroupMember` | Redirect to current roster after assignment or removal. |
| `POST /work/research` | `changePublishingSavedReference` | Save an exact locator or remove one owned by the signed-in reader. |
| `POST /work/branding` | `saveHomepageCollections` | Save the checked order or reload available choices after a conflict. |
| `POST /work/drafts` | `createPublishingDraft` | Start or resume a private outline. |
| `POST /work/drafts/{draft}` | `changePublishingDraft` | Save the draft revision, save the preview as an edition, or manage named agent access. |
| `POST /work/books` | `savePublishingEdition` | Redirect to the latest saved book, or show stale edition, denied role, unavailable record, or invalid input. |
| `POST /work/collections` | `createPublishingCollection` | Redirect to collection history or reject an invalid or existing slug. |
| `POST /work/collections/{id}/preview` | `previewPublishingCollection` | Render reviewed pins and order. |
| `POST /work/collections/{id}/publish` | `publishPublishingCollection` | Redirect to the exact reader or show review recovery. |
| `POST /work/collections/{id}/withdraw` | `withdrawPublishingCollection` | Open the selected release’s withdrawal impact review. |
| `GET /read/{slug}/{release}/download` and `GET /read/{slug}/{release}/download.xml` | `downloadRelease`, `downloadReleaseXml` | Stream Markdown or XML for an available exact release. |
| `GET\|PATCH /work/account/settings` | `publishing-account-read`, `publishing-account-write` | Read sign-in details or save the display name, username, or password. |
| `GET\|POST /work/account/verify` | `publishing-account-verify-provider`, `publishing-account-reauthenticate` | Start or continue a protected account edit through the provider. |
| `POST /work/account/email` and `POST /work/account/email/{changeId}` | `publishing-account-email`, `publishing-account-confirm-email` | Stage email verification or confirm the active challenge. |
| `GET\|PATCH /work/account/emails` | `publishing-account-list-emails`, `publishing-account-manage-email` | List verified addresses, make a verified secondary address primary, or remove a secondary address. |
| `PUT /work/account/notice-preferences` | `publishing-notice-preferences` | Save per-account enabled topic IDs. |
| `GET\|POST /work/account/notification-rules`, `PUT\|DELETE /work/account/notification-rules/{rule}` | `publishing-notification-list`, `publishing-notification-create`, `publishing-notification-update`, `publishing-notification-delete` | Read available books and rules, create a rule, change its scope or frequency, or remove it. Rules start empty and are independent of the Notices inbox. |
| `GET /work/branding/settings`, `PUT|DELETE /work/branding/settings/{asset}` | `publishing-brand-settings`, `publishing-brand-save`, `publishing-brand-remove` | Read, save or remove a revisioned asset. |
| `GET /branding/{asset}/{digest}` | `publishing-brand-image` | Serve the selected brand asset by digest and slot. |
| `GET /auth/sign-in`, `GET /auth/callback`, `POST /auth/sign-out` | `publishing-sign-in`, `publishing-auth-callback`, `publishing-sign-out` | Provider handoff, verified return, or end session. |
| `GET /theme.css`, `GET /fonts/geist.woff2`, `GET /fonts/space-grotesk.woff2` | `publishing-theme`, `publishing-font-geist`, `publishing-font-space-grotesk` | Shared visual assets consumed by the browser shell. |

[Native route declarations](../apps/web/src/publishing/product.ts) · [Approved operation IDs](../apps/api/specs/openapi.yaml)

### Native request details

| Family | Inputs and authority | Outcome and recovery |
| --- | --- | --- |
| Account read and direct update | The account session identifies the person. PATCH accepts `{ kind: 'display-name', displayName }`, `{ kind: 'username', username }`, or `{ kind: 'password', newPassword }`. Writes require the application origin and an `Idempotency-Key`. | The read returns provider sign-in details and the recent-authentication requirement. A display-name update returns `{ displayName }`. Credential writes return a receipt. A conflict keeps the editor open. An unconfirmed credential write leads to a fresh read or password recovery. |
| Email and renewed proof | Add an address with `{ kind: 'email', email, purpose: 'secondary' }`. Confirm with the issued change ID and an eight-digit code. Make a verified secondary address primary with `{ action: 'make-primary', email }`. Removal uses `{ action: 'remove', email }`. | The challenge returns an ID, expiry, and resend time. Verification adds a secondary address. Promotion requires fresh proof and updates the existing provider account and local primary. The previous primary remains verified. Existing email change clients may omit `purpose` to verify and replace the primary in one flow. |
| Branding | Administration and the application origin are required for writes. Select the `logo`, `wordmark`, or `favicon` slot and the current `expectedRevision`. PUT carries an `image/png` body. | A successful write returns the updated profile and revision. HTTP 409 lets the administrator review saved settings without losing the pending image. Digest-addressed public reads return the saved image or 404. |
| Notice preferences | The signed-in account sends `{ enabledTopics: [...] }` from the owning application origin. Topics are the publication and withdrawal preferences presented in Account. | Confirm the saved set and use it on the next feed read. Unauthorized writes return 403. Malformed preferences return 422. |
| Email notification rules | The signed-in account sends `{ event, frequency, bookIds }` for creation and updates. Events are `action-required` and `book-updated`. Frequencies are `real-time`, `daily`, and `weekly`. Use `null` for all accessible books or provide a list of authorized book IDs. Writes require the application origin. | Reads and successful writes return `{ books, rules }` for the signed-in account. Overlapping rules for the same event return 409. Unknown rule updates return 404. Malformed rules and inaccessible book selections return 422. |
| Saved XML and public exact files | Workspace XML delivery uses the retained ID and current scope. Public files substitute the exact release ID in the reader address. | A successful response is a downloadable attachment. XML provides an ETag and byte count. HTML feedback stays on the corresponding reader or preview, and file access errors retain their response status. |

## Machine consumers

| Client | Contract | Acceptance |
| --- | --- | --- |
| Anonymous HTTP | `GET /api/v1/collections` → `listPublishedCollections` | Collection titles and stable slugs for currently discoverable releases. |
| Anonymous HTTP | `GET /api/v1/collections/{slug}/releases/{release}` → `getPublishedRelease` | Exact release ID, title, ordered manifest and Markdown. Withdrawn or unknown exact release returns 404. |
| MCP | `exact_release` at `treeseed://collections/{slug}/releases/{release}` → `getPublishedRelease` | Read the exact public release without an account. |
| MCP | `getMyGrant`, `requestAgentScope`, `getAgentScopeRequest`, `getAgentEdition` | An enrolled agent inspects its current grants, requests one exact edition, checks the sponsor's decision, and reads the edition while the grant is valid. The new agent operation contracts are MCP-only. |
| Operator or extension developer | `trsd`, selected profile, profile lock, and the deployment stack | Resolve, build, launch, check readiness, and run a disposable publishing round trip before using an image or release package. |

[HTTP catalog](openapi.yaml) · [MCP resource](mcp.yaml) · [Runtime architecture](architecture.md) · [Installation and extension workflows](workflows.md#installation-and-extension-workflows)

## Workflow state coverage

Start each state with its documented role and fixture. Capture desktop at 1440 × 868 and compact at 390 × 844. Record the renderer and image source with the run. Use one reference for paths that render identically. Keep machine responses, action redirects, and invisible authorization behavior in protocol tests.

The runtime has a generic browser problem presentation for many invalid inputs. The catalog uses the distinct operational states that change the user's recovery step. A generic 503 or an unbranded text-only response has a response contract. A new screen for those failures would require a separate design and implementation decision. Likewise, authoring autosave, an in-app discovery-and-invitation flow, and self-registration are outside the current standalone workflow.

[Mockup and capture catalog](mockups/README.md) · [Test entry point](../tests/publishing/audit.sh)


## Workspace sign-in access and invitations

| Surface | Browser path | Entry and acceptance states |
| --- | --- | --- |
| Sign-in access | `/work/account/access` | Account settings or the guest sign-in options. Show linked methods and only the current account’s recovery cases. Show broker settings and recovery administration only to the workspace administrator. |
| Group invitations | `/work/groups/{group}/invitations` | Group access. Issue an invitation, review delivery, retry a failure, or cancel pending access. |
| Invitation review | `/work/invitations/{invitation}` | Delivered link. Sign in and confirm the group and role. Deny reads and writes for another account or a closed invitation. |

The browser form handlers are `publishing-account-access-submit`, `publishing-group-invitations-submit`, and `publishing-invitation-submit`. Provider proofs return to `/auth/identity/callback` through `publishing-identity-callback`. These browser actions use the existing publication workspace frame, CSRF-bound forms, and private response headers.
