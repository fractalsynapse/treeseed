import type { RecoveryReviewPages } from './recovery-review.ts';
import type { ReaderOptions } from '../../../../packages/knowledge/src/reader.ts';
import type { AuthoringPages, ReadingPages } from './document-types.ts';
import type { AgentGrantPages, AuthorityPages } from './grant-types.ts';
import type { seriesMetadata } from '../../../../packages/knowledge/src/xml/snapshots.ts';
import type { PublicLibrary } from './public-library-types.ts';
import type { ReleasePages } from './release-types.ts';
import type { Project } from './project-types.ts';
import type { ComponentProps } from 'react';
import type { ExportForm } from '../../../../packages/ui/src/exports/ExportForm.tsx';
import type { browserContinuations } from '../../../../packages/access/src/browser-continuations.ts';
import type { SignInDetails } from '../../../../packages/access/src/account-provider.ts';
import type { IdentityConnectionSettings } from '../../../../packages/ui/src/account/IdentityConnectionSettings.tsx';
import type { NoticePreferences } from '../../../../packages/ui/src/account/NoticePreferences.tsx';
import type { SignInChoice } from '../../../../packages/access/src/sign-in-presentation.ts';
import type { BrandSlot } from '../../../../packages/workspace/src/branding-contract.ts';

export type DocumentCard = { title: string; path: string; label: string; scopeId?: string | null; editionLabel?: string;
  related?: { path: string; title: string; label: string } };
type ExportEdition = { documentId: string; path: string; title: string; number?: number };
export type MarkdownExportPresentation = {
  form?: ComponentProps<typeof ExportForm>; unavailableSnapshot?: boolean; superseded?: boolean;
  snapshot?: {
    receipt: { origin?: string; exportId: string; asOf: string; documentCount: number; filename: string; sha256: string; downloadPath: string };
    cutoff: string; selection: string; markdown: string; editions: ExportEdition[];
    manifestGroups: { label: string; editions: ExportEdition[] }[];
  };
  excerpt?: { type: string; title: string; number: number; effectiveOn?: string; bodyMarkdown: string; additionalMarkdown?: string };
};
type LibraryView = {
  signIn?: string; unavailable?: boolean; filters?: URLSearchParams; error?: string; nextCursor?: string | null;
  groups?: { label: string; link: string | null; moreLabel?: string; drafts?: boolean;
    page: { items: DocumentCard[]; nextCursor?: string | null; total?: number } }[];
  relationships?: { type: string; id: string; name: string; label: string; empty: string; options: { id: string; title: string }[] }[];
};
type Link = { path: string; title: string };
type Book = {
  slug: string; title: string; summary: string; editionNumber: number | null; versionId: string | null;
  publishedAt: string; editionPath: string; publicPath: string; bodyMarkdown: string;
};
type Reader<BookProjection extends Book> = {
  profile: { publicReaderMode?: string; publicRecordOrigin: string };
  versionParameter: string;
  read(request: Request, slug: string, versionId?: string): Promise<BookProjection | null | undefined>;
  present(request: Request, book: BookProjection, exact: boolean): Promise<{
    productName: string; typeLabel: string; quoteTitle: boolean; citationTitle: string;
    currentEditionArrow?: boolean; featuredSection?: { id: string; title: string; text: string }; library: { href: string; label: string }; editionLinks: Link[];
    relations: { relationsFirst: boolean; relatedLabel: string; related: { title: string; links: Link[]; compactSpacing?: boolean }[] };
  }>;
};
type Row = { path: string; title: string; caption?: string; supporting?: string[]; actionLabel?: string;
  status?: { label: string; tone?: 'positive' | 'attention' | 'neutral' } };
type Priority = { title: string; path: string; action: string; caption: string };
type Account = { displayName: string; capabilities: string[] };
type Entry = { account?: Account; redirect?: string };
type Group = {
  name: string; description?: string;
  items: { title: string; path: string; caption: string }[];
};
type Notice = {
  id: string; title: string; topicLabel: string; path?: string; timeLabel: string;
  createdAt: string; readAt: string | null; attribution?: string; action?: string; actionLabel?: string;
};

export type SharedPageContext<BookProjection extends Book = Book, Releases = ReleasePages> = {
  readerOptions?(markdown: string): ReaderOptions;
  unavailable: { path: string; home: { href: string; label: string }; library: { href: string; label: string } };
  entry: { workspace: string; signIn: string; signedIn(request: Request): Promise<boolean> };
  auth: {
    recoveryPath: string; continueEndpoint: string; primaryProvider: string; directSignIn?: string;
    choices: SignInChoice[]; providerLabels?: ReadonlyMap<string, string>;
    heading?: string; introduction: string; accountMismatch: string;
    resetHref?: string; resetLabel: string; resetIntro: string; primaryRecoveryLabel: string; primaryRecoveryHelp: string;
    recoveryContact?: { name: string; href: string };
    safeResume(value: string, url: URL): string;
    identifyResume(path: string): { routeId: string; params: Record<string, string> } | undefined;
    browser: Pick<ReturnType<typeof browserContinuations>, 'browserCookie' | 'browserProof' | 'browserCsrf' | 'readBrowserCookie'>;
  };
  search: {
    path: string; storageKey: string; recordKinds: Readonly<Record<string, string>>;
    editions: Readonly<Record<string, string>>; defaultEdition: string;
    kindHeadings?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    allowed(account: Account): boolean;
    read(request: Request, filters: URLSearchParams): Promise<{ status: number; items?: (Row & { kind: string })[]; nextCursor?: string | null }>;
    scopes(request: Request): Promise<{ id: string; name: string }[] | undefined>;
  };
  invitations: {
    path: string; storageKey: string;
    present(account: Account): { back: { href: string; label: string }; limited: boolean; compact: boolean; shellClass?: string; backClass?: string; heading: string; introduction: string; empty: string; section: string };
    read(request: Request, cursor: string | null): Promise<{ items: Row[]; nextCursor: string | null } | undefined>;
  };
  administration: {
    summary: string; navigationLabel: string;
    links: { capability: string; title: string; caption: string; href: string; action?: { href: string; label: string } }[];
    priority(request: Request, account: Account): Promise<Priority | undefined>;
  };
  xmlExports: {
    path: string; library: string; templateLabel: string; downloadPrefix: string;
    countLabels: Record<string, string>; currentCountLabels: Record<string, string>;
    allowed(account: Account): boolean;
    series(request: Request, id: string): Promise<Response>;
    snapshot(request: Request, id: string): Promise<Response>;
    history(request: Request, id: string, query?: URLSearchParams): Promise<Response>;
    list(request: Request, query: URLSearchParams): Promise<Response>;
    form(request: Request): Promise<ComponentProps<typeof ExportForm> | undefined>;
  };
  account: {
    workspaceName: string; product: string; accountName: string; overviewPath: string;
    signOutPath: string; recoveryPath: string; passwordRecoveryPath: string;
    viewEndpoint: string; verifyEndpoint: string; beginEndpoint: string; confirmEndpoint: string; savePreferencesEndpoint: string;
    sectionLinks?: { href: string; title: string }[];
    noticeOptions: ComponentProps<typeof NoticePreferences>['options']; noticeRefreshEvent?: string;
    csrf(request: Request): string;
    allowProfile(request: Request): Promise<boolean>;
    readProfile(request: Request): Promise<SignInDetails | null>;
    readPreferences(request: Request): Promise<ComponentProps<typeof NoticePreferences>['initial'] | undefined>;
  };
  library: {
    path: string; storageKey: string; createPath: string; defaultEdition: string;
    types: [string, string][]; editions: [string, string][];
    featuredType?: { id: string; rangeId: string; singular: string; plural: string };
    canDraft(account: Account): boolean; canListScopes(account: Account): boolean;
    scopes(request: Request): Promise<{ id: string; name: string }[] | null>;
    export(request: Request, id: string): Promise<{ signIn?: string; unavailable?: boolean; unavailableSnapshot?: boolean; presentation?: MarkdownExportPresentation }>;
    read(request: Request): Promise<LibraryView>;
  };
  projects: {
    parameter: string; directory: string; createPath: string; introduction: string; emptyHint: string; storageKey: string;
    createEndpoint: string; titlePlaceholder?: string; archiveConsequences: string[]; restoredMessage: string;
    canRead(account: Account): boolean; canCreate(account: Account): boolean;
    csrf(request: Request): string;
    referenceTime(): Date;
    date(instant: string): string; shortDate(instant: string, reference: Date): string;
    list(request: Request, query: URLSearchParams): Promise<{ items: { project: Project }[]; canCreate: boolean; nextCursor: string | null } | undefined>;
    read(request: Request, id: string): Promise<{ status: number; data?: Project }>;
    scopes(request: Request): Promise<{ id: string; name: string }[]>;
    creationReturn(request: Request, url: URL): Promise<string | undefined>;
    readEndpoint(id: string): string; updateEndpoint(id: string): string;
  };
  audit: {
    path: string; administration: string; storageKey: string;
    allowed(account: Account): boolean;
    filters(query: URLSearchParams): URLSearchParams;
    read(request: Request, filter: URLSearchParams, cursor: string | null):
      Promise<{ caption: string; events: unknown; mode?: string; nextCursor: string | null } | undefined>;
  };
  recoveryReview?: RecoveryReviewPages;
  identity: {
    path: string; administration: string; signIn: string; workspaceName: string;
    allowed(account: Account): boolean;
    csrf(request: Request): string;
    providerName(provider: string): string;
    providerHelp(provider: string): string | undefined;
    checkedAt(instant: string): string;
    saveEndpoint(id: string): string; disableEndpoint(id: string): string; verifyEndpoint(id: string): string;
    connections(request: Request): Promise<{ items: { id: string; provider: string; state: 'unconfigured' | 'configured' | 'failed' | 'disabled' | 'verified';
      issuer: string | null; clientId: string | null; checkedAt: string | null; revision: number }[] } | undefined>;
    options(request: Request, id: string): Promise<{ items: ComponentProps<typeof IdentityConnectionSettings>['options'] } | undefined>;
    recoveries(request: Request, cursor: string | null): Promise<{ items: { path: string; title: string; label: string }[]; nextCursor: string | null } | undefined>;
  };
  home: {
    workspaceName: string; library: string;
    read(request: Request): Promise<{ editorial: boolean; limited: boolean; hasSecondaryPanel: boolean; mainClass?: string; presentation: unknown;
      drafts: Row[]; groups: { name: string; path: string }[] } | undefined>;
  };
  releases: Releases;
  publicLibrary: PublicLibrary;
  backups: {
    path: string; administration: string; library: string; currentExport: string; startEndpoint: string; adminLabel: string;
    countLabels: Record<string, string>; downloadPrefix: string;
    isTemplateView(url: URL): boolean;
    csrf(request: Request): string | undefined;
    mayRead(account: Account): boolean; mayCreate(account: Account): boolean;
    latest(request: Request): Promise<ReturnType<typeof seriesMetadata> | undefined>;
    job(request: Request, id: string): Promise<{ state: string; requestedAt: string } | undefined>;
  };
  agents: AgentGrantPages;
  authority: AuthorityPages;
  documentReading: ReadingPages;
  documentAuthoring: AuthoringPages;
  settings: {
    path: string; administration: string; library: string; introduction: string;
    productName: string; profileLabel: string; profileId: string; nameLabel: string; brandFallback: string;
    read(request: Request): Promise<Response>;
    canManageIdentity(account: Account): boolean;
    csrf(request: Request): string;
    endpoint: string; brandEndpoints: Record<BrandSlot, string>;
    signInPresentation: {
      localName: string; localLabel: string; endpoint: string;
      read(request: Request): Promise<import('../../../../packages/access/src/sign-in-presentation.ts').SignInSettings | undefined>;
    };
    wordmarkTreatment?: { brightness: number; contrast: number };
  };
  workspaceEntry(request: Request, url: URL): Promise<Entry>;
  reader: Reader<BookProjection>;
  group: {
    parameter: string; home: string; search(id: string): string; library(id: string): string;
    read(request: Request, id: string): Promise<Group | undefined>;
  };
  notices: {
    path: string; preferences: string; storageKey: string;
    csrf(request: Request): string;
    read(request: Request, account: Account, cursor: string | null): Promise<{ items: Notice[]; nextCursor: string | null } | undefined>;
  };
};

export function sharedPages(locals: object) {
  const { sharedPages: override, defaultSharedPages: defaults } = locals as { sharedPages?: SharedPageContext; defaultSharedPages?: SharedPageContext };
  const pages = override ?? defaults;
  if (!pages) throw new Error('Shared Web pages require a product page context.');
  return pages;
}
