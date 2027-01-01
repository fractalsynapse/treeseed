ALTER TABLE installation_workspace ADD COLUMN restore_destination uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE installation_workspace ADD COLUMN test_copy boolean NOT NULL DEFAULT false;

CREATE TABLE publishing_restored_ownership (
  kind text NOT NULL CHECK (kind IN ('draft','reference','editorial')),
  id text NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (kind,id)
);
CREATE TABLE publishing_archive_grants (
  sponsor_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  binding uuid NOT NULL,
  PRIMARY KEY (sponsor_id,agent_subject,agent_client)
);
CREATE TABLE publishing_archive_uploads (
  id uuid PRIMARY KEY,
  agent jsonb NOT NULL,
  total_bytes integer NOT NULL CHECK (total_bytes BETWEEN 1 AND 67108864),
  received_bytes integer NOT NULL DEFAULT 0 CHECK (received_bytes BETWEEN 0 AND total_bytes),
  expires_at timestamptz NOT NULL
);
CREATE TABLE publishing_archive_parts (
  upload_id uuid NOT NULL REFERENCES publishing_archive_uploads(id) ON DELETE CASCADE,
  byte_offset integer NOT NULL CHECK (byte_offset >= 0),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 262144),
  PRIMARY KEY (upload_id,byte_offset)
);
CREATE TABLE publishing_restore_approvals (
  id uuid PRIMARY KEY REFERENCES tree_transfer_reviews(id) ON DELETE CASCADE,
  agent jsonb NOT NULL,
  archive jsonb NOT NULL,
  destination jsonb NOT NULL,
  mode text NOT NULL CHECK (mode IN ('recovery','test-copy')),
  digest text NOT NULL CHECK (length(digest) = 64),
  source text NOT NULL,
  cutoff timestamptz NOT NULL,
  counts jsonb NOT NULL,
  proof jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  decision text CHECK (decision IN ('approved','declined')),
  decided_by text REFERENCES tree_users(id),
  CHECK ((decision IS NULL) = (decided_by IS NULL))
);
