type Link = { path: string; label: string };
type Account = { displayName: string; capabilities: string[] };
export type DocumentEdition = {
  id: string; title: string; number: number; summary: string; path: string;
  status: string; createdAt: string; effectiveAt?: string | null; parentVersionId?: string | null;
};
export type EditionHistory = {
  items: (DocumentEdition & { evidence?: Link })[];
  nextCursor: string | null;
  pending?: unknown;
  progress?: Link;
};
type Comparison = {
  base: DocumentEdition | null; candidate: DocumentEdition; history?: EditionHistory; data: unknown;
  progress?: Link; evidence?: Link[];
};
type ReadResult = { signIn?: string; edition?: DocumentEdition; documentType?: string; data?: unknown };
export type ReadingPages = {
  documentParameter: string; editionParameter: string; library: string;
  documentPath(id: string): string;
  date(instant: string): string;
  read(request: Request, documentId: string, editionId?: string): Promise<ReadResult>;
  history(request: Request, documentId: string, result: ReadResult, cursor: string | null): Promise<EditionHistory | undefined>;
  compare(request: Request, documentId: string, edition: DocumentEdition, documentType: string | undefined,
    baseId: string | undefined, cursor: string | null): Promise<Comparison | undefined>;
  present(request: Request, url: URL, result: { data?: unknown }, exact: boolean, account?: Account): Promise<unknown>;
};
export type DraftFrame = {
  title: string;
  account?: Account;
  back: Link;
  library: string;
  showLibraryFallback: boolean;
  isFirstEdition: boolean;
  focused: boolean;
  highlighted: boolean;
  intro?: string;
  subtitle?: string;
  base?: { path: string; label: string };
  baseLabel?: string;
  staleTitle?: string;
  staleVersion?: number;
  recordBadge?: string;
  replacementHeading?: string;
  replacementBadge?: string;
  replacementCompareBadge?: string;
  inReviewLabel?: string;
  formId: string;
  canSave: boolean;
};
export type AuthoringPages = {
  documentParameter: string;
  read(request: Request, url: URL, documentId?: string): Promise<{
    redirect?: string; frame?: DraftFrame; editor?: unknown; handoff?: unknown;
  }>;
};
