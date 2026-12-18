import type { PoolClient } from 'pg';

/** Exercise the same writes during review and always discard the result. */
export async function reviewArchiveWrites(db: PoolClient, write: () => Promise<void>) {
  await db.query('SAVEPOINT knowledge_archive_review');
  try { await write(); }
  finally {
    await db.query('ROLLBACK TO SAVEPOINT knowledge_archive_review');
    await db.query('RELEASE SAVEPOINT knowledge_archive_review');
  }
}

export function isArchiveDataError(error: unknown): error is Error & { code: string; constraint?: string } {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && /^(22|23)/.test(error.code);
}
