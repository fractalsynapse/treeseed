import type { PublicationListEntry, PublishedRecord } from '../../../../packages/ui/src/publication/models.ts';

type Account = { capabilities: string[] };
type Source = { kind: string; versionId?: string };
type Entry<S extends Source, R extends PublicationListEntry> = R & { source: S };
type Listing<S extends Source, R extends PublicationListEntry> = { items: Entry<S, R>[]; nextCursor: string | null };
type Book = { title: string; editionNumber: number | null; editionPath: string; slug: string; kind: string };
type Details = { path: string | null; effectiveAt?: string | null };
type Preview<S extends Source> = {
  source: S; sourceDetails: Details; edition: Book; publication: PublishedRecord | null; publicSeriesState?: 'current' | 'earlier';
  canPublish: boolean; blockers: string[]; digest: string;
};
type PreviewPresentation = {
  readyState: string; readyTitle: string; publishLabel: string; reviewMessage: string;
  waitUntil?: string; needsRefresh?: boolean; blockers: string[];
};
type Expired<S extends Source> = { source: S; sourceDetails: Details; editionNumber: number | null; editionPath: string; slug: string; title: string };

export type ReleasePages<S extends Source = Source, R extends PublicationListEntry = PublicationListEntry> = {
  path: string; administration: string; previewPath: string; externalOrigin?: string;
  sourceTypes: { id: string; label: string }[]; sourcePrompt: string; addressHelp: string; publicViewHelp: string;
  publicPaths: Record<string, string>; documentLabels: Record<string, string>; unnumberedLabel: string;
  allowed(account: Account): boolean; canWithdraw(account: Account): boolean;
  csrf(request: Request): string;
  createEndpoint: string; withdrawEndpoint(id: string): string; publishEndpoint(id: string): string;
  now(): Date; date(instant: string): string; deadline(instant: string): string;
  sourceFromSearch(query: URLSearchParams): S | undefined;
  sourcePath(source: S): string; start(source: S, slug?: string): string;
  hasCurrentAddress?(source: S): boolean;
  withdrawalAction?(source: S, editionNumber: number | null): string;
  previewPresentation?(preview: Preview<S>, renewed: boolean): PreviewPresentation;
  officialHeading(type: string | null): string; caption(book: Book): string;
  list(request: Request, query: URLSearchParams): Promise<Listing<S, R> | undefined>;
  history(request: Request, id: string, first?: Listing<S, R>): Promise<{ selected: Entry<S, R>; history: Entry<S, R>[] } | undefined>;
  choices(request: Request, query: URLSearchParams, items: Entry<S, R>[]): Promise<{
    choices: { source: S; label: string; slug: string }[]; pinned?: boolean; nextCursor?: string | null;
  }>;
  priority(request: Request, items: Entry<S, R>[]): Promise<{ edition: { title: string; number: number; effectiveAt: string | null };
    previousNumber: number | null; path: string } | null>;
  readEdition(request: Request, source: S): Promise<{ number: number; status: string; path: string } | undefined>;
  preview(request: Request, id: string): Promise<{ status: number; preview?: Preview<S>; expired?: Expired<S> }>;
};
