import type { Pool } from 'pg';
import { catalogTransaction } from './postgres.ts';

const initialCatalogMigration = `
CREATE TABLE IF NOT EXISTS knowledge_publisher_grants (
  id text PRIMARY KEY,
  team_id text NOT NULL,
  source_installation_id text NOT NULL,
  source_origin text NOT NULL,
  credential_digest text NOT NULL UNIQUE,
  request_key text NOT NULL,
  revoked_at timestamptz,
  UNIQUE (team_id, request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_one_active_publisher_grant
  ON knowledge_publisher_grants (team_id, source_installation_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS knowledge_listings (
  id text PRIMARY KEY,
  team_id text NOT NULL,
  source_installation_id text NOT NULL,
  source_origin text NOT NULL,
  source_collection_id text NOT NULL,
  UNIQUE (team_id, source_installation_id, source_collection_id)
);

CREATE TABLE IF NOT EXISTS knowledge_publications (
  id text PRIMARY KEY,
  listing_id text NOT NULL REFERENCES knowledge_listings(id),
  release_id text NOT NULL UNIQUE,
  source_release_id text NOT NULL,
  grant_id text NOT NULL REFERENCES knowledge_publisher_grants(id),
  input jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('awaiting_artifact', 'verifying', 'published', 'failed', 'withdrawn')),
  pending_xml bytea CHECK (octet_length(pending_xml) BETWEEN 1 AND 8388608),
  lease_id text,
  ready_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  location jsonb,
  failure text,
  UNIQUE (listing_id, source_release_id),
  CHECK ((status = 'verifying') = (pending_xml IS NOT NULL)),
  CHECK (status <> 'published' OR (published_at IS NOT NULL AND location IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS knowledge_publications_pending ON knowledge_publications (ready_at, id) WHERE status = 'verifying';
CREATE INDEX IF NOT EXISTS knowledge_publications_current ON knowledge_publications (listing_id, published_at DESC, release_id DESC)
  WHERE status = 'published';


CREATE TABLE IF NOT EXISTS knowledge_publication_requests (
  grant_id text NOT NULL REFERENCES knowledge_publisher_grants(id),
  request_key text NOT NULL,
  publication_id text NOT NULL REFERENCES knowledge_publications(id),
  PRIMARY KEY (grant_id, request_key)
);
`;

const r2CatalogMigration = `
ALTER TABLE knowledge_publications ADD COLUMN IF NOT EXISTS legacy_tree_location jsonb;
CREATE TABLE IF NOT EXISTS knowledge_release_editions (
  release_id text NOT NULL REFERENCES knowledge_publications(release_id) ON DELETE CASCADE,
  edition_index integer NOT NULL CHECK (edition_index BETWEEN 0 AND 99),
  markdown text NOT NULL,
  PRIMARY KEY (release_id, edition_index)
);
`;

export function prepareCatalogSchema(pool: Pool) {
  return catalogTransaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(83002, 1)');
    await db.query(initialCatalogMigration);
    await db.query(r2CatalogMigration);
  });
}

export async function requireR2Exports(pool: Pool) {
  const pending = await pool.query(`SELECT 1 FROM knowledge_publications
    WHERE location IS NOT NULL AND location->>'backend' IS DISTINCT FROM 'r2' LIMIT 1`);
  if (pending.rowCount) {
    throw new Error('Backfill the retained Knowledge exports to R2 before enabling this catalog.');
  }
}
