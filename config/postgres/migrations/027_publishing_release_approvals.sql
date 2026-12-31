CREATE TABLE publishing_release_approvals (
  preview_id text PRIMARY KEY REFERENCES publication_previews(id) ON DELETE CASCADE,
  collection_id uuid NOT NULL REFERENCES tree_collections(id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  agent_name text NOT NULL,
  sponsor_id text NOT NULL REFERENCES tree_users(id),
  grant_binding text NOT NULL,
  digest text NOT NULL CHECK (length(digest) = 64),
  requested_at timestamptz,
  decision text CHECK (decision IN ('approved', 'declined')),
  decided_by text REFERENCES tree_users(id),
  decided_at timestamptz,
  CHECK ((decision IS NULL) = (decided_by IS NULL)),
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK (decision IS NULL OR requested_at IS NOT NULL)
);
CREATE INDEX publishing_release_approval_queue
  ON publishing_release_approvals (collection_id, requested_at DESC)
  WHERE requested_at IS NOT NULL AND decision IS NULL;
