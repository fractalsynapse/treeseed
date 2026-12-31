import type { Context } from 'cordis';
import type { PublishingPresentation } from '../../../../packages/ui/src/presentation.ts';
import { evidencePlacements } from '../../../../packages/knowledge/src/evidence-links.ts';
import type {} from '../../../../packages/knowledge/src/publishing-evidence.ts';

export function evidenceReader(reader: PublishingPresentation['releaseReader'], service?: Context['publishingEvidence']) {
  return async (release: Parameters<typeof reader>[0], reference?: Parameters<typeof reader>[1],
    workspace?: Parameters<typeof reader>[2], scope?: { group: string } | { slug: string; id: string }) => {
    const relevant = release.manifest.filter(book => evidencePlacements(book.markdown).length);
    if (!service || !scope || !relevant.length) return reader(release, reference, workspace);
    const publicScope = 'slug' in scope ? scope : undefined;
    const groups = publicScope ? await service.groupsForBooks(relevant.map(book => book.book_id)) : undefined;
    const projections = await Promise.all(relevant.map(async book => {
      const group = 'group' in scope ? scope.group : groups?.get(book.book_id);
      return [book.id, group ? await service.projection(group, book.markdown, publicScope) : {}] as const;
    }));
    return reader(release, reference, workspace, new Map(projections));
  };
}
