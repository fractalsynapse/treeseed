import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingDocumentSnapshot, workspaceEditionPath } from '../../knowledge/src/default-document-policy.ts';
import type { DocumentActor } from '../../knowledge/src/document-operation-policy.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { RecordPublicationPolicy, RecordReleaseEdition, RecordReleaseReader } from './record-publication.ts';
import type {} from './record-publication-operations.ts';

type Principal = Actor & DocumentActor & { capabilities: string[] };
export type BookSource = { kind: 'document'; documentId: string; versionId: string };
type Edition = RecordReleaseEdition & { kind: 'document'; documentType: 'book'; summary: string; publicPath: string; bodyMarkdown: string };
type Details = { path: string; effectiveAt: string | null };
export type BookRelease = { source: BookSource; edition: Edition; groupId: string };
const unavailable = () => new PublishingError(404, 'The requested publication is unavailable.');
const conflict = (message: string) => new PublishingError(409, message);

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingWorkingGroups', 'publishingDocumentVersions', 'publishingReleaseService'],
  provides: ['recordPublicationPolicy'],
  apply(ctx) {
    const { publishingWorkingGroups: groups, publishingDocumentVersions: versions, publishingReleaseService: releases } = ctx;
    const policy: RecordPublicationPolicy<Principal, BookSource, Edition, BookRelease, Details, RecordReleaseReader<BookRelease, Edition>> = {
      series(source, slug) {
        if (source.kind !== 'document' || !source.documentId || !source.versionId || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) {
          throw new PublishingError(422, 'Choose an exact book edition and a valid public address.');
        }
        return { kind: 'document', id: source.documentId, versionId: source.versionId, slug };
      },
      authorize(actor, action) {
        if (!actor.capabilities.includes(action === 'withdraw' ? 'publication:withdraw' : 'publication:manage')) throw unavailable();
      },
      async historyScope(actor) {
        const groupIds = actor.administrator ? undefined : (await groups.groups(actor)).filter(group => group.role === 'publisher').map(group => group.id);
        return { sourceKind: 'document', groupIds };
      },
      async authorizeWithdrawal(db, actor, payload) {
        if (payload.source?.kind !== 'document') throw unavailable();
        if (payload.groupId) await groups.requireRole(db, actor, payload.groupId, 'publisher');
        else if (!actor.administrator) throw unavailable();
      },
      async render(db, actor, { source, slug }, at) {
        const snapshot = await publishingDocumentSnapshot(versions, db, actor, at);
        const book = snapshot.book(source.documentId);
        const version = snapshot.exact(book.id, source.versionId);
        if (!version || book.document_type !== 'book') throw unavailable();
        if (book.team_id) await groups.requireRole(db, actor, book.team_id, 'publisher');
        else if (!actor.administrator) throw unavailable();
        const publicPath = '/read/' + encodeURIComponent(slug);
        const edition: Edition = { slug, versionId: version.id, kind: 'document', documentType: 'book',
          title: version.content.title, summary: version.content.summary ?? '', bodyMarkdown: version.content.bodyMarkdown,
          publicPath, editionPath: publicPath + '/' + encodeURIComponent(version.id), editionNumber: version.number };
        return { projection: { source, edition, groupId: book.team_id ?? '' }, blockers: [],
          sourceDetails: { path: workspaceEditionPath(book.id, version.id), effectiveAt: version.effectiveAt?.toISOString() ?? null } };
      },
      async reader(db, workspace) {
        const rows = await releases.listReleases<BookRelease>(db, workspace, { sourceKind: 'document' });
        const eligible = new Set(rows.filter(row => !row.withdrawn_at).map(row => row.id));
        const current = new Map<string, string>();
        for (const row of rows) if (!current.has(row.slug) && eligible.has(row.id)) current.set(row.slug, row.id);
        return { project: payload => payload.edition, eligible: id => eligible.has(id), current: slug => current.get(slug) };
      },
      sourceDetails: details => details, onPublish: async () => {}, referenceTime: () => undefined,
      requireReason(reason) {
        if (typeof reason !== 'string' || !reason.trim()) throw new PublishingError(422, 'Enter a withdrawal reason.');
        return reason.trim();
      },
      unavailable, expired: () => conflict('This preview expired. Create a fresh preview to review the edition.'),
      reviewConflict: (_reason, message) => conflict(message), withdrawalConflict: () => conflict('The publication changed.'),
      idempotencyConflict: conflict,
      pageErrors: { unavailable, invalidCursor: () => new PublishingError(400, 'This page link does not match the current filters.') },
    };
    ctx.provide('recordPublicationPolicy', policy as unknown as typeof ctx.recordPublicationPolicy);
  },
});
