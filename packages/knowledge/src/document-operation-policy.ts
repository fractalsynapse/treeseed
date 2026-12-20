import type { OperationChannel, OperationInput } from '../../runtime/src/operations.ts';

export type DocumentOperationPolicy<Actor> = {
  unavailable(): Error;
  list(actor: Actor, query: OperationInput['query']): unknown;
  create(actor: Actor, input: unknown, key: string): unknown;
  read(actor: Actor, id: string, version?: string): unknown;
  revise(actor: Actor, id: string, input: unknown, key: string): unknown;
  editions(actor: Actor, id: string, limit: number, cursor?: string): unknown;
  compare(actor: Actor, id: string, version: string, base?: string): unknown;
  exact(actor: Actor, id: string, version: string, channel: OperationChannel): unknown;
};

type DocumentSnapshot<Book extends { id: string }, Edition> = {
  book(id: string): Book;
  effective(id: string): Edition | undefined;
  exact(id: string, version: string): Edition | undefined;
};

export function workspaceDocumentReader<Actor, Book extends { id: string }, Edition,
  Snapshot extends DocumentSnapshot<Book, Edition>, View, EditionView extends { links?: unknown[] }>(
  load: (actor: Actor) => Promise<Snapshot>,
  policy: {
    book(snapshot: Snapshot, book: Book, edition: Edition | undefined, mode: 'current' | 'exact'): View;
    edition(snapshot: Snapshot, book: Book, edition: Edition): EditionView;
    unavailable(): Error;
  },
) {
  async function select(actor: Actor, id: string, version?: string) {
    const snapshot = await load(actor);
    const book = snapshot.book(id);
    const effective = snapshot.effective(book.id);
    const selected = version ? snapshot.exact(book.id, version) : effective;
    if (version && !selected) throw policy.unavailable();
    return { snapshot, book, effective, selected };
  }

  return {
    async read(actor: Actor, id: string, version?: string) {
      const { snapshot, book, effective, selected } = await select(actor, id, version);
      const mode: 'current' | 'exact' = version ? 'exact' : 'current';
      const effectiveVersion = effective ? policy.edition(snapshot, book, effective) : null;
      const selectedVersion = selected ? policy.edition(snapshot, book, selected) : null;
      return { snapshot, book, selected, mode, result: {
        document: policy.book(snapshot, book, selected, mode), effectiveVersion, selectedVersion,
        links: selectedVersion?.links ?? [],
      } };
    },
    async exact(actor: Actor, id: string, version: string) {
      const { snapshot, book, selected } = await select(actor, id, version);
      if (!selected) throw policy.unavailable();
      return { snapshot, book, selected, result: policy.edition(snapshot, book, selected) };
    },
  };
}
