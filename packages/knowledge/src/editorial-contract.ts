export type EditorialStatus = 'pending' | 'changes-requested' | 'approved';
export type EditorialFindingInput = { section: string; quote?: string; text: string };
export type EditorialFinding = EditorialFindingInput & { id: string; kind: 'human' | 'agent'; author: string };

export const editorialPath = (book: string, edition: string, section?: string) =>
  '/work/books/' + encodeURIComponent(book) + '/review?' + new URLSearchParams({ edition, ...(section && { section }) });

export const editorialStatus = (status?: EditorialStatus) =>
  status === 'approved' ? 'Editorially approved' : status === 'changes-requested' ? 'Changes requested'
    : status === 'pending' ? 'In editorial review' : 'No editorial review';

export const editorialTaskLabel = (kind: 'assigned' | 'changes-requested') =>
  kind === 'assigned' ? 'Review requested' : 'Revision requested';
