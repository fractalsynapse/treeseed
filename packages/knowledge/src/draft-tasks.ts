type Draft = { id: string; number: number; author_id: string | null; effectiveAt: Date | null; created_at: string; content: { title: string } };

export function documentDraftTasks(author: string, books: Iterable<{ id: string }>, history: (id: string) => readonly Draft[],
  path: (documentId: string, versionId: string) => string) {
  const drafts = Array.from(books).flatMap(({ id }) => {
    const edition = history(id).find(version => !version.effectiveAt && version.author_id === author);
    return edition ? [{ id, edition }] : [];
  }).sort((left, right) => Date.parse(right.edition.created_at) - Date.parse(left.edition.created_at)
    || left.edition.id.localeCompare(right.edition.id));
  return drafts.slice(0, 20).map(({ id, edition }) => ({
    kind: 'draft', title: edition.content.title, targetId: id, versionId: edition.id, candidateNumber: edition.number,
    dueAt: null, path: path(id, edition.id),
  }));
}
