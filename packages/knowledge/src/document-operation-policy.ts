import type { DocumentCreationPolicy, DocumentRevisionPolicy, EditionRevision, NewDocument } from './document-workflow.ts';
import type { WorkspaceBookQuery } from './workspace-search.ts';
import type { Json } from '../../runtime/src/digest.ts';
import type { PageErrors } from '../../workspace/src/paging.ts';
import type { OperationChannel } from '../../runtime/src/operations.ts';

type BookEntry = { id: string; document_type: string; team_id: string | null };
export type IndexEdition = { id: string; parent_version_id: string | null; number: number; effectiveAt?: Date | null };
export type DocumentActor = { id: string; kind: string; workspaceId: string; teamIds: readonly string[]; grants?: unknown };
type EditionView = { links?: unknown[] };

export type DocumentOperationPolicy<Actor extends DocumentActor, Book extends BookEntry, Edition extends IndexEdition,
  Snapshot extends DocumentSnapshot<Book, Edition> & { at: Date; books: ReadonlyMap<string, Book>; history(id: string): Edition[] },
  View, ProjectedEdition extends EditionView> = {
  snapshot(actor: Actor, at: Date): Promise<Snapshot>;
  referenceTime(): Date | undefined;
  book(snapshot: Snapshot, book: Book, edition: Edition | undefined, mode: 'current' | 'exact'): View;
  edition(snapshot: Snapshot, book: Book, edition: Edition): ProjectedEdition;
  extendRead?(snapshot: Snapshot, selected: Edition | undefined, mode: 'current' | 'exact', projected: ProjectedEdition | null): object;
  extendExact?(actor: Actor, snapshot: Snapshot, book: Book, edition: Edition, channel: OperationChannel): Promise<object>;
  unavailable(): Error;
  list: {
    validate(snapshot: Snapshot, query: WorkspaceBookQuery): void;
    matches(snapshot: Snapshot, book: Book, edition: Edition, query: WorkspaceBookQuery, current: boolean): boolean;
    project(snapshot: Snapshot, book: Book, edition: Edition, current: boolean): { id: string; title: string };
    filters(query: WorkspaceBookQuery): readonly unknown[];
    pageErrors: PageErrors;
  };
  history: { project(snapshot: Snapshot, book: Book, edition: Edition): unknown; pageErrors: PageErrors };
  creation(actor: Actor, input: NewDocument): DocumentCreationPolicy<NewDocument, Json>;
  revision(actor: Actor, id: string, input: EditionRevision): DocumentRevisionPolicy<Record<string, unknown>, Json>;
};

export type DocumentSnapshot<Book extends { id: string }, Edition> = {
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
