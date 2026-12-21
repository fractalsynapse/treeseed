import type { Pool } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError, titleText } from '../../runtime/src/record-input.ts';
import { unavailableWorkspaceRecord as unavailable, workspacePageErrors } from '../../workspace/src/default-directory-policy.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { DocumentActor, DocumentOperationPolicy, IndexEdition } from './document-operation-policy.ts';
import type { EditionRevision } from './document-workflow.ts';
import type { DocumentVersions } from './documents.ts';
import { workspaceSearchMatcher } from './workspace-search.ts';
import type {} from './document-operations.ts';

type Principal = Actor & DocumentActor;
type Book = { id: string; document_type: string; team_id: string | null; title: string; visibility: 'team' | 'organization' };
type Content = { title: string; bodyMarkdown: string; summary?: string; related?: string | null };
type Stored = IndexEdition & { content: Content; created_at: string; document_id: string };
type Edition = Stored & { effectiveAt: Date | null };
const conflict = (message: string) => new PublishingError(409, message);

export const workspaceBookPath = (id: string) => `/work/knowledge/${encodeURIComponent(id)}`;
export const workspaceEditionPath = (id: string, version: string) => `${workspaceBookPath(id)}/versions/${encodeURIComponent(version)}`;

export function publishingDocumentSnapshot(versions: DocumentVersions, db: Pick<Pool, 'query'>, actor: DocumentActor, at: Date) {
  return versions.readDocumentSnapshot<Book, Stored, Edition, never>(db, { workspaceId: actor.workspaceId, teams: actor.teamIds }, at, at, {
    projectEdition: row => ({ ...row.edition, effectiveAt: row.effective_at ? new Date(row.effective_at) : null }),
    unavailable,
  });
}

function projectEdition(book: Book, edition: Edition, effective?: Edition) {
  return { id: edition.id, documentId: book.id, number: edition.number, title: edition.content.title,
    summary: edition.content.summary ?? '', bodyMarkdown: edition.content.bodyMarkdown,
    status: edition.effectiveAt && edition.id === effective?.id ? 'in_force' : edition.effectiveAt ? 'historical' : 'draft',
    createdAt: edition.created_at, effectiveAt: edition.effectiveAt?.toISOString() ?? null,
    parentVersionId: edition.parent_version_id, path: workspaceEditionPath(book.id, edition.id), links: [] };
}

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['documentOperationPolicy'],
  inject: ['publishingDatabase', 'publishingWorkingGroups', 'publishingDocumentVersions', 'publishingAccess'],
  apply(ctx) {
    const { publishingDatabase: db, publishingWorkingGroups: groups, publishingDocumentVersions: versions } = ctx;
    const snapshot = async (actor: Principal, at: Date) => {
      const index = await publishingDocumentSnapshot(versions, db, actor, at);
      // Collection releases pin drafts independently of the effective-edition ledger.
      return { ...index, effective: (id: string) => index.effective(id) ?? index.history(id)[0] };
    };
    const validateScope = (actor: Principal, db: Parameters<typeof groups.requireRole>[0], team: string | null) => {
      if (team) return groups.requireRole(db, actor, team, 'editor');
      if (!actor.administrator) throw unavailable();
      return Promise.resolve();
    };
    const edition = (index: Awaited<ReturnType<typeof snapshot>>, book: Book, version: Edition) =>
      projectEdition(book, version, index.effective(book.id));
    const policy: DocumentOperationPolicy<Principal, Book, Edition, Awaited<ReturnType<typeof snapshot>>, unknown, ReturnType<typeof projectEdition>> = {
      snapshot, referenceTime: () => undefined, unavailable, edition,
      book: (_index, book, current) => ({
        id: book.id, title: current?.content.title ?? book.title, type: book.document_type, teamId: book.team_id, path: workspaceBookPath(book.id),
      }),
      list: {
        validate: () => {},
        matches: (_index, _book, version, query) => workspaceSearchMatcher(query.q)(version.content.title, version.content.bodyMarkdown),
        project: (index, book, version) => ({ ...edition(index, book, version), versionId: version.id, id: book.id, type: book.document_type, teamId: book.team_id }),
        filters: () => [], pageErrors: workspacePageErrors,
      },
      history: { project: edition, pageErrors: workspacePageErrors },
      creation(actor, input) {
        return {
          async authorize(client, { teamId, visibility }) {
            titleText(input.title);
            if (input.type !== 'book') throw new PublishingError(422, 'Choose a book.');
            if (visibility === 'team' && !teamId) throw new PublishingError(422, 'Select a working group.');
            if (visibility === 'organization' && !actor.administrator) throw unavailable();
            await validateScope(actor, client, teamId);
          },
          async project(_client, entry) { return { ...entry, path: workspaceBookPath(entry.id) }; }, conflict,
        };
      },
      revision(actor, id, input: EditionRevision & Partial<Content>) {
        const read = (title: string) => ({ title: titleText(title), summary: input.summary?.trim() ?? '', bodyMarkdown: input.bodyMarkdown ?? '' });
        return {
          async normalize(_db, title) { return { ...read(title), baseVersionId: input.baseVersionId }; },
          async authorize(client, book) { await validateScope(actor, client, book.team_id); },
          async prepare(client, _now, title) {
            const content = read(title);
            if (!content.bodyMarkdown.trim()) throw new PublishingError(422, 'Enter the text of the book.');
            const currentVersionId = await versions.readHeadEditionId(client, id) ?? null;
            return {
              currentVersionId,
              async content() { return content; },
              async project(row) {
                const stored = row as Stored;
                return { id: stored.id, documentId: id, number: stored.number, ...content, path: workspaceEditionPath(id, stored.id) };
              },
            };
          },
          unavailable, invalidTitle: () => new PublishingError(422, 'Enter a title.'),
          invalidBase: () => conflict('A newer edition exists. Reopen the book before revising.'), conflict,
        };
      },
    };
    ctx.provide('documentOperationPolicy', policy as unknown as typeof ctx.documentOperationPolicy);
  },
});
