CREATE TABLE publishing_release_dispositions (
  id uuid PRIMARY KEY,
  collection_id uuid NOT NULL REFERENCES tree_collections(id) ON DELETE CASCADE,
  release_id text NOT NULL REFERENCES publications(id),
  creator_id text REFERENCES tree_users(id),
  agent jsonb,
  change jsonb NOT NULL,
  impact jsonb NOT NULL,
  digest text NOT NULL CHECK (length(digest) = 64),
  successor_digest text,
  expires_at timestamptz NOT NULL,
  requested_at timestamptz,
  decision text CHECK (decision IN ('approved', 'declined')),
  decided_by text REFERENCES tree_users(id),
  decided_at timestamptz,
  applied_at timestamptz,
  successor_id text REFERENCES publications(id),
  receipt jsonb,
  CHECK ((agent IS NULL) = (requested_at IS NULL)),
  CHECK ((decision IS NULL) = (decided_by IS NULL)),
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK (decision IS NULL OR agent IS NOT NULL),
  CHECK ((receipt IS NULL) = (applied_at IS NULL)),
  CHECK (creator_id IS NOT NULL OR receipt IS NOT NULL),
  CHECK (agent IS NULL OR receipt IS NULL OR decision = 'approved'),
  CHECK (successor_id IS NULL OR (receipt IS NOT NULL AND successor_digest IS NOT NULL))
);
CREATE INDEX publishing_release_disposition_queue
  ON publishing_release_dispositions (collection_id, requested_at DESC)
  WHERE decision IS NULL AND requested_at IS NOT NULL;
CREATE INDEX publishing_release_disposition_history
  ON publishing_release_dispositions (collection_id, release_id, applied_at) WHERE applied_at IS NOT NULL;
CREATE UNIQUE INDEX publishing_release_one_successor
  ON publishing_release_dispositions (release_id) WHERE successor_id IS NOT NULL;
