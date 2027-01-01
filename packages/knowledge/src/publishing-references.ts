import type { Edition } from './edition.ts';

export const workspaceEditionPath = (book: string, edition: string) =>
  `/work/books/${encodeURIComponent(book)}?edition=${encodeURIComponent(edition)}`;

export const publicReleasePath = (slug: string, release: string) =>
  `/read/${encodeURIComponent(slug)}/${encodeURIComponent(release)}`;

export const bookAnchor = (edition: string) => 'book-' + edition;
export const sectionPrefix = (edition: string) => 'edition-' + edition + '-';
export const sectionAnchor = (edition: string, section: string) => sectionPrefix(edition) + section;

export function editionCitation(book: Pick<Edition, 'title' | 'number'>, url: string,
  release?: { title: string; publishedAt?: string }, section?: string) {
  const heading = section ? `“${section}” in ` : '';
  const publication = release ? `, in ${release.title}${release.publishedAt ? `, published ${release.publishedAt.slice(0, 10)}` : ''}` : '';
  return `${heading}${book.title}, edition ${book.number}${publication}. ${url}`;
}

export function releaseCitation(title: string, url: string, publishedAt?: string) {
  return `${title}${publishedAt ? `, published ${publishedAt.slice(0, 10)}` : ''}. ${url}`;
}
