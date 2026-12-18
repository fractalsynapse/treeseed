# TreeSeed mockups

Review these publishing surfaces at desktop and mobile widths. TreeSeed carries forward the warm editorial surfaces, content hierarchy, navigation, field treatments, and responsive behavior of the original TeamSeed designs. The labels and records below refer to publishing.

| State | Desktop | Mobile |
| --- | --- | --- |
| Library before publication | [Desktop](library-empty-desktop.png) | [Mobile](library-empty-mobile.png) |
| Library with a published collection | [Desktop](library-desktop.png) | [Mobile](library-mobile.png) |
| Workspace | [Desktop](workspace-desktop.png) | [Mobile](workspace-mobile.png) |
| Working group | [Desktop](working-group-desktop.png) | [Mobile](working-group-mobile.png) |
| Book editor | [Desktop](book-editor-desktop.png) | [Mobile](book-editor-mobile.png) |
| Edition comparison | [Desktop](edition-comparison-desktop.png) | [Mobile](edition-comparison-mobile.png) |
| Release review | [Desktop](release-review-desktop.png) | [Mobile](release-review-mobile.png) |
| Exact collection reader | [Desktop](collection-reader-desktop.png) | [Mobile](collection-reader-mobile.png) |
| Import and export in a working group | [Desktop](group-transfer-desktop.png) | [Mobile](group-transfer-mobile.png) |
| Review an XML book import | [Desktop](import-review-desktop.png) | [Mobile](import-review-mobile.png) |
| Backup history and restore entry | [Desktop](backup-history-desktop.png) | [Mobile](backup-history-mobile.png) |
| Review a Historical knowledge restore | [Desktop](restore-review-desktop.png) | [Mobile](restore-review-mobile.png) |
| Test-copy restore receipt | [Desktop](restore-receipt-desktop.png) | [Mobile](restore-receipt-mobile.png) |
| Keycloak sign-in | [Desktop](sign-in-desktop.png) | [Mobile](sign-in-mobile.png) |
| Invalid credentials | [Desktop](sign-in-error-desktop.png) | [Mobile](sign-in-error-mobile.png) |
| Request password reset | [Desktop](password-reset-desktop.png) | [Mobile](password-reset-mobile.png) |
| Password reset email sent | [Desktop](password-reset-sent-desktop.png) | [Mobile](password-reset-sent-mobile.png) |
| Set a new password | [Desktop](password-update-desktop.png) | [Mobile](password-update-mobile.png) |

These review references were captured in Chromium at 1440 × 868 and 390 × 844. The fixture includes the Editors working group, the linked Handbook and Checklist books, and the Operations handbook collection. Readers see only the two exact editions selected for the release. Transfer captures use a separate Transfer editors group with two linked books and a published collection, then restore its backup into a fresh installation.

To refresh the captures, stop running TreeSeed and TeamSeed stacks and run the disposable publishing audit. Review the resulting images against the [design index](../design-index.md) before replacing the references.

```sh
TREESEED_MOCKUP_DIRECTORY=/tmp/treeseed-mockups npm run audit:publishing -- full
```
