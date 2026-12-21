type Account = { capabilities: string[] };
type RecoveryProof = {
  title: string;
  providerLabel: string;
  displayName?: string;
  records?: string[];
  verifiedAt?: string | null;
  expiresAt?: string | null;
};

export type RecoveryReview = {
  state: 'proof_required' | 'review_ready' | 'resolved';
  path: string;
  revision: number;
  proofs: RecoveryProof[];
  impacts: { kind: string; state: 'present' | 'none' | 'unavailable' }[];
  disposition?: { label: string; reason: string; actor: string; recordedAt: string } | null;
};

export type RecoveryReviewPages = {
  parameter?: string;
  connectionsPath: string;
  allowed(account: Account): boolean;
  read(request: Request, id: string): Promise<RecoveryReview | undefined>;
  endpoint(id: string): string;
  csrf(request: Request): string | undefined;
  now(): number;
  time(value: string): string;
  deadline(value: string): string;
  impactLabel(kind: string): string;
  dispositions: Record<string, string>;
};
