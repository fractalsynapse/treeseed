import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('packages/sdk/dist/', root);

// Ship the same relative app and package layout that the TypeScript build uses.
rmSync(output, { recursive: true, force: true });
for (const path of [
  'apps/api/specs',
  'apps/mcp/specs',
  'apps/web/specs',
  'apps/web/src/pages',
  'apps/web/src/shared-pages',
  'apps/web/src/host',
  'config/postgres/migrations',
  'config/deployment',
  'config/keycloak/themes/treeseed',
  'packages/ui/src/assets/treeseed-logo.png',
  'packages/ui/src/public/BookReader.astro',
  'packages/ui/src/public/EditionHeading.astro',
  'packages/ui/src/public/NotFound.astro',
  'packages/ui/src/public/PageFrame.astro',
  'packages/ui/src/public/PublicEdition.astro',
  'packages/ui/src/public/public-fallback.css',
  'packages/ui/src/exports/CurrentSnapshotHistory.astro',
  'packages/ui/src/exports/ExportSelector.astro',
  'packages/ui/src/exports/MarkdownReceipt.astro',
  'packages/ui/src/exports/MarkdownDownloadStatus.astro',
  'packages/ui/src/exports/SnapshotPreview.astro',
  'packages/ui/src/exports/snapshot-preview.css',
  'packages/ui/src/workspace/organization-settings.css',
  'packages/ui/src/workspace/record-command.css',
  'packages/ui/src/workspace/workspace-heading.css',
  'packages/ui/src/workspace/record-facts.css',
  'packages/ui/src/workspace/CollectionPager.astro',
  'packages/ui/src/workspace/WorkspaceShell.astro',
  'packages/ui/src/workspace/NavigationIcon.astro',
  'packages/ui/src/workspace/PageTabs.astro',
  'packages/ui/src/workspace/RecordRows.astro',
  'packages/ui/src/workspace/ActionCallout.astro',
  'packages/ui/src/workspace/GroupDocuments.astro',
  'packages/ui/src/workspace/DocumentCard.astro',
  'packages/ui/src/workspace/AdministrationLinks.astro',
  'packages/ui/src/workspace/AuditEventList.astro',
  'packages/ui/src/publication/PublicationRecords.astro',
  'packages/ui/src/authoring/EditionText.astro',
  'packages/ui/src/authoring/DefaultDocumentEditor.astro',
  'packages/ui/src/account/account-sign-in-details.css',
  'packages/ui/src/account/AuthPanel.astro',
  'packages/ui/src/account/NoticeList.astro',
  'packages/ui/src/account/notice-list.css',
  'packages/ui/src/publishing.css',
  'packages/ui/src/publishing-drafts.css',
  'packages/ui/src/publishing-evidence.css',
  'packages/ui/src/publishing-editorial.css',
  'packages/ui/src/publishing-proposals.css',
  'packages/ui/src/workspace/InvitationReview.astro',
  'packages/ui/src/workspace/InvitationDetails.astro',
  'packages/ui/src/publication/VisitorPreview.astro',
  'packages/ui/src/publication/PublicationPreview.astro',
  'packages/ui/src/theme.css',
  'profiles/publication/cordis.yml',
  'profiles/bundles/hosted-storage.yml',
]) {
  const destination = new URL(path, output);
  mkdirSync(dirname(fileURLToPath(destination)), { recursive: true });
  cpSync(new URL(path, root), destination, {
    recursive: true, filter: source => path !== 'apps/web/src/shared-pages' || !/\.tsx?$/.test(source),
  });
}

const { version } = JSON.parse(readFileSync(new URL('packages/sdk/package.json', root), 'utf8')) as { version: string };
const sdkMetadata = new URL('packages/sdk/package.json', output);
mkdirSync(dirname(fileURLToPath(sdkMetadata)), { recursive: true });
writeFileSync(sdkMetadata, JSON.stringify({ version, type: 'module' }) + '\n');
