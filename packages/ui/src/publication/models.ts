type EditionSummary = {
  editionNumber: number | null;
  editionPath: string;
  title: string;
  publishedAt: string;
  versionId: string | null;
  documentType: string | null;
};
export type PublishedRecord = {
  id: string;
  source: { kind: string };
  edition: EditionSummary;
  state: 'published' | 'withdrawn';
};
export type PublicationListEntry = PublishedRecord & {
  publicSeriesState: 'current' | 'earlier' | 'withdrawn';
  withdrawnAt: string | null;
};
