import type { EditorialStatus } from '../../knowledge/src/editorial-contract.ts';
import { recordId, PublishingError } from '../../runtime/src/record-input.ts';

export type ProposalBase = { id: string; withdrawn: boolean } | null;
export type ProposalInput = { revision: number; base: ProposalBase; editions: string[]; note?: string };
export type ProposalEdition = { id: string; book: string; title: string; number: number; path: string; editorial?: EditorialStatus };
export type ProposalIssue = {
  severity: 'blocking' | 'warning';
  code: 'empty' | 'unavailable_edition' | 'duplicate_book' | 'missing_evidence' |
    'private_evidence' | 'omitted_related' | 'stale_base' | 'stale_revision';
  message: string;
  edition?: string;
};
export type ProposalValidation = { ready: boolean; issues: ProposalIssue[] };
export type SelectedEdition = { id: string; item: ProposalEdition | null };
export type ProposalState = {
  collection: string; title: string; revision: number; base: ProposalBase; latest: ProposalBase;
  baseNumber: number | null; latestNumber: number | null; editions: SelectedEdition[]; note: string;
};
export type ProposalDiscovery = { proposal: ProposalState; items: ProposalEdition[]; more: boolean };
export type ProposalSaveResult = { validation: ProposalValidation; saved: ProposalState | null };
export type ProposalAgent = { subject: string; name: string; granted: boolean };

export const sameProposalBase = (first: ProposalBase, second: ProposalBase) =>
  first?.id === second?.id && first?.withdrawn === second?.withdrawn;

export function proposalInput(value: unknown): ProposalInput {
  const input = value as Partial<ProposalInput> | null;
  if (!input || !Number.isInteger(input.revision) || input.revision! < 0 ||
    (input.base !== null && (typeof input.base?.id !== 'string' || typeof input.base.withdrawn !== 'boolean')) ||
    !Array.isArray(input.editions) || input.editions.length > 100 ||
    (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 4000))) {
    throw new PublishingError(422, 'Choose up to 100 exact editions and enter a note of up to 4,000 characters.');
  }
  const base = input.base && { id: recordId(input.base.id), withdrawn: input.base.withdrawn };
  return { revision: input.revision!, base, editions: input.editions.map(recordId), note: input.note?.trim() ?? '' };
}

export const collectionPath = (id: string) => '/work/collections/' + encodeURIComponent(id);
export const proposalDataPath = (id: string) => collectionPath(id) + '/proposal-data';
