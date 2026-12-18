CREATE TABLE tree_transfer_exports (
  id uuid PRIMARY KEY,
  group_id uuid REFERENCES tree_groups(id),
  profile text NOT NULL CHECK (profile IN ('current_edition', 'historical_knowledge')),
  owner_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sha256 text NOT NULL,
  bytes bigint NOT NULL,
  CHECK ((profile = 'current_edition') = (group_id IS NOT NULL))
);
CREATE INDEX tree_transfer_exports_history ON tree_transfer_exports (created_at DESC, id);

CREATE TABLE tree_transfer_reviews (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  group_id uuid REFERENCES tree_groups(id),
  sha256 text NOT NULL,
  payload jsonb,
  expires_at timestamptz NOT NULL,
  receipt jsonb,
  CHECK ((payload IS NULL) <> (receipt IS NULL))
);

CREATE TABLE tree_restored_group_grants (
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('reader', 'editor', 'publisher')),
  PRIMARY KEY (group_id, email)
);

CREATE TABLE tree_imported_collection_pins (
  collection_id uuid PRIMARY KEY REFERENCES tree_collections(id),
  editions jsonb NOT NULL CHECK (jsonb_typeof(editions)='array' AND jsonb_array_length(editions)>0)
);

CREATE TABLE tree_transfer_backups (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('queued', 'creating', 'ready', 'failed')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  export_id uuid REFERENCES tree_transfer_exports(id),
  CHECK ((state='ready') = (export_id IS NOT NULL))
);
