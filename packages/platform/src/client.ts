export type PublishedCollection = { slug: string; title: string };
export type PublishedEdition = { id: string; book_id: string; number: number; title: string; markdown: string; related: string | null };
export type PublishedRelease = { id: string; title: string; manifest: PublishedEdition[]; markdown: string };

export function publishingClient(origin: URL, request: typeof fetch = fetch) {
  async function get<T>(path: string): Promise<T> {
    const result = await request(new URL(path, origin), { headers: { Accept: 'application/json' } });
    if (!result.ok) throw new Error(`TreeSeed returned HTTP ${result.status}.`);
    return result.json() as Promise<T>;
  }
  return {
    collections: () => get<PublishedCollection[]>('/api/v1/collections'),
    release: (slug: string, id: string) => get<PublishedRelease>(
      `/api/v1/collections/${encodeURIComponent(slug)}/releases/${encodeURIComponent(id)}`),
  };
}
