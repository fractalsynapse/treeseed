# TreeSeed design index

[Visual system](design.md) · [Service workflows](workflows.md) · [Responsive mockups](mockups/README.md)

| Workflow | Product routes | Implementation reference |
| --- | --- | --- |
| Read and cite | `/`, `/read/{slug}`, `/read/{slug}/{release}` | Library grid, contents rail, exact citation, Markdown download. |
| Work as a group | `/work`, `/work/groups/{group}` | Workspace masthead and rail, scoped work lists, group roles. |
| Write and compare | `/work/books/{book}` | Editorial text, edition navigation, related editions, comparison and save controls. |
| Publish and withdraw | `/work/collections/{id}`, `/work/collections/{id}/preview` | Ordered release review, publication confirmation, and release history. |
| Import, export, and restore | `/work/transfers`, `/read/{slug}/{release}/download.xml` | Group selection, edition chooser, upload review, backup history, exact downloads, restore receipt. |
| Manage your account | `/work/account`, `/work/account/notices`, `/work/branding` | In-app sign-in details, recent verification, password and email changes, notification preferences, and administrator branding. |
| Find books and collections | `/work/search`, `/` | Scoped edition results, public collection discovery, and filter-bound page links. |
| Sign in and recover | `/auth/sign-in`, `/auth/callback`, Keycloak `treeseed` realm | Branded provider pages for sign-in, invalid credentials, password setup and reset, verification, and expired links. |

The [sitemap](sitemap.yaml), [OpenAPI catalog](openapi.yaml), and [MCP catalog](mcp.yaml) link to their owning apps. The visual refresh keeps publishing routes and operation bindings stable. Browser and provider-owned credential actions keep their original authorization boundaries.

Review desktop and mobile for the empty and populated library, exact reader, workspace, book editor and comparison, release review, and Keycloak sign-in and recovery. Use the disposable publishing audit with known fixtures and record the source, viewport, and interaction alongside each image. The [mockup index](mockups/README.md) lists the review references.

The import, export, and restore states have functional browser coverage and desktop and mobile review captures in the mockup index. [Transfer workflow](workflows.md#import-xml-export-backup-and-restore)
