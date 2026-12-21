import type { seriesMetadata } from '../../../../packages/knowledge/src/xml/snapshots.ts';

export type PublicShelf = { id: string; title: string; exportLabel?: string; chooserLabel?: string };
export type PublicBookCard = {
  title: string; publicPath: string; editionPath: string; versionId?: string | null; editionNumber: number | null;
  variant: string; appearance?: Record<string, string>; label: string; shelfIds: string[]; parent?: { path: string; title: string; label: string };
};
type Filter = { name: string; id: string; label: string; empty: string;
  options: { value: string; label: string; parent?: string }[]; parentFilter?: string; compact?: boolean };
export type PublicLibrary = {
  path: string; home: string; signIn: string; title: string; introduction: string; xmlIntroduction: string; productName: string;
  emptyPublishedLabel: string; pageLabel: string; searchLabel: string; unavailableLabel: string; templateLabel?: string;
  profile: { publicReaderMode?: string; publicRecordOrigin: string }; filters: string[];
  shelves: PublicShelf[];
  read(request: Request, filter: URLSearchParams): Promise<{ status: number; items: PublicBookCard[]; nextCursor: string | null }>;
  facets(request: Request, filter: URLSearchParams): Promise<Filter[]>;
  countLabel?(filters: URLSearchParams, facets: Filter[], count: number, paged: boolean): string | undefined;
  preview(request: Request, selected: string[]): Promise<ReturnType<typeof seriesMetadata> | null>;
  scopeLabel(selected: PublicShelf[]): string;
};
