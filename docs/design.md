# TreeSeed product design

TreeSeed gives working groups a place to edit books and publish ordered collections. A reader can follow links between exact editions, cite the saved release, and download its Markdown. The visual language follows TeamSeed’s original editorial library, document reader, workspace, and Keycloak sign-in. [Design index](design-index.md) · [Publishing workflows](workflows.md)

## Visual language

Use warm paper for the canvas, off-white for cards and forms, a subtle surface for navigation, and pine for the primary action. Thin dividers, quiet contextual panels, and restrained elevation give long-form text room to breathe. [TeamSeed design source](https://github.com/fractalsynapse/teamseed/blob/d4851136262158493afbd28531ffed755308b414/docs/design.md#visual-language)

![The inherited TeamSeed color reference with light and dark palettes and sample controls.](color-palette.png)

| Role | TreeSeed light palette |
| --- | --- |
| Canvas and panels | `#F7F5EE`, `#FFFEFA`, `#F1F1E9` |
| Text and supporting text | `#182A23`, `#4F6258` |
| Dividers and interactive borders | `#D7DDD4`, `#758278` |
| Primary action and hover | `#245843`, `#1D4937` |
| Focus and selected surfaces | `#2959A3`, `#E3F0E5` |
| Error text and surface | `#8F2B37`, `#FBE8E9` |

Use Space Grotesk for headings and Geist for text, navigation, labels, and metadata. Keep reading text near 17 px and 68 characters per line. Use a 4 px spacing rhythm, 6 px control radii, 9–12 px card radii, and 44 px touch targets. The light palette is the implemented reference for this pass.

Use the supplied [TreeSeed logo](../packages/ui/src/assets/treeseed-logo.png) in the application and Keycloak mastheads and as the default favicon. The application uses a saved workspace logo in its masthead and chooses a saved favicon, then a saved logo, before the product favicon. Earlier mockups show the former four-leaf mark.

## Page anatomy

| Surface | Design |
| --- | --- |
| Public library | A restrained masthead, an editorial heading and short description, then a collection grid with pine-accented cards. If the library is empty, show the publishing entry point. |
| Release reader | Return to the library above a contents rail, the working reading column, and an exact-reference panel. Name each book and edition. Keep exact links and Markdown export within reach of the reader. Stack these regions on compact screens. |
| Workspace | Keep the masthead above a quiet navigation rail and a task-focused main area. Highlight the current area. Use a labeled menu on compact screens. Put working groups and collections in separate panels. |
| Group and book | Use panel, field, and editorial reading patterns. Put creation controls beside their scope. Keep a book’s exact edition, related links, and comparison information together. |
| Collection review | Show exact edition order and a preview before publication. Keep release history and withdrawal distinct from the publish action. |
| Keycloak | Use the same paper canvas, TreeSeed wordmark, typography, narrow card, and pine action across sign-in, password setup and recovery. Keycloak owns credentials, validation, and email actions. |

Keep headings, navigation, and action labels tied to actual publishing tasks. Preserve one page heading, keyboard focus, semantic landmarks, and readable form labels at desktop and compact sizes.
