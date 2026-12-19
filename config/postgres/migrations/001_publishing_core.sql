-- Shared workspace and XML ownership baseline.
CREATE TABLE workspaces (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 240),
  public_reader_mode text NOT NULL DEFAULT 'built_in' CHECK (public_reader_mode IN ('built_in', 'external')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE installation_workspace (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  workspace_id text NOT NULL UNIQUE REFERENCES workspaces(id)
);

CREATE TABLE tree_users (
  id text PRIMARY KEY,
  email text NOT NULL,
  administrator boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX tree_initial_administrator ON tree_users (administrator) WHERE administrator;
CREATE TABLE browser_sessions (
  identifier_digest text PRIMARY KEY,
  principal_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  identity_id text,
  oidc_logout_hint text,
  authenticated_at timestamptz
);
CREATE INDEX browser_sessions_identity ON browser_sessions (identity_id) WHERE identity_id IS NOT NULL;
CREATE INDEX browser_sessions_expiry ON browser_sessions (expires_at);
CREATE TABLE tree_signins (
  token text PRIMARY KEY,
  state text NOT NULL,
  verifier text NOT NULL,
  nonce text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE tree_groups (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  workspace_id text NOT NULL DEFAULT 'standalone' REFERENCES workspaces(id),
  stable_id text,
  description text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, name),
  UNIQUE (workspace_id, stable_id)
);
CREATE TABLE tree_members (
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  user_id text NOT NULL REFERENCES tree_users(id),
  role text NOT NULL CHECK (role IN ('reader', 'editor', 'publisher')),
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE documents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  document_type text NOT NULL,
  title text NOT NULL,
  team_id text,
  UNIQUE (workspace_id, id),
  visibility text NOT NULL CHECK (visibility IN ('organization', 'team')),
  CHECK (visibility <> 'team' OR team_id IS NOT NULL)
);

CREATE TABLE document_editions (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES documents(id),
  number integer NOT NULL CHECK (number >= 1),
  parent_version_id text,
  author_id text,
  created_at timestamptz NOT NULL,
  content jsonb NOT NULL,
  review_visible boolean NOT NULL DEFAULT false,
  participant_visible boolean NOT NULL DEFAULT false,
  UNIQUE (document_id, number),
  UNIQUE (document_id, id),
  FOREIGN KEY (document_id, parent_version_id) REFERENCES document_editions(document_id, id)
);

CREATE TABLE effective_editions (
  document_id text NOT NULL,
  version_id text PRIMARY KEY,
  effective_at timestamptz NOT NULL,
  FOREIGN KEY (document_id, version_id) REFERENCES document_editions(document_id, id),
  UNIQUE (document_id, effective_at)
);

CREATE TABLE tree_collections (
  id uuid PRIMARY KEY,
  group_id text NOT NULL,
  slug text NOT NULL UNIQUE,
  title text NOT NULL
);

CREATE TABLE idempotent_writes (
    workspace_id text NOT NULL,
    actor_id text NOT NULL,
    operation_id text NOT NULL,
    target_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_digest text NOT NULL,
    result jsonb NOT NULL
);

ALTER TABLE idempotent_writes
    ADD CONSTRAINT idempotent_writes_pkey PRIMARY KEY (workspace_id, actor_id, operation_id, target_id, idempotency_key);

CREATE TABLE publication_series (
  workspace_id text NOT NULL,
  slug text NOT NULL,
  source_kind text NOT NULL CHECK (char_length(source_kind) BETWEEN 1 AND 128),
  source_id text NOT NULL,
  PRIMARY KEY (workspace_id, slug),
  UNIQUE (workspace_id, source_kind, source_id)
);

CREATE TABLE publication_previews (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  creator_id text NOT NULL,
  preview jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE publications (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  slug text NOT NULL,
  version_id text,
  publication_sequence bigint GENERATED ALWAYS AS IDENTITY,
  preview_id text NOT NULL UNIQUE REFERENCES publication_previews(id),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  withdrawn_at timestamptz,
  FOREIGN KEY (workspace_id, slug) REFERENCES publication_series(workspace_id, slug),
  UNIQUE NULLS NOT DISTINCT (workspace_id, slug, version_id)
);

CREATE INDEX publications_latest ON publications (workspace_id, slug, publication_sequence DESC);

CREATE TABLE publication_audit (
  id text PRIMARY KEY,
  publication_id text NOT NULL REFERENCES publications(id),
  operation text NOT NULL CHECK (operation IN ('published', 'withdrawn')),
  actor_id text NOT NULL,
  reason text,
  recorded_at timestamptz NOT NULL,
  UNIQUE (publication_id, operation),
  CHECK ((operation = 'withdrawn') = (reason IS NOT NULL))
);

CREATE TABLE imported_public_editions (
  workspace_id text NOT NULL,
  id text NOT NULL,
  slug text NOT NULL,
  payload jsonb NOT NULL,
  published_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, slug)
);

CREATE TABLE knowledge_exports (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  receipt jsonb NOT NULL,
  editions jsonb NOT NULL CHECK (jsonb_array_length(editions) > 0)
);

CREATE INDEX knowledge_exports_workspace ON knowledge_exports (workspace_id, id);

CREATE TABLE knowledge_xml_series (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id),
  profile text NOT NULL CHECK (profile IN ('current_edition', 'historical_knowledge', 'template')),
  audience text NOT NULL CHECK (audience IN ('authenticated', 'public')),
  scope jsonb NOT NULL,
  owner_id text,
  owner_kind text CHECK (owner_kind IN ('human', 'agent')),
  head_id text,
  UNIQUE (workspace_id, id)
);

CREATE TABLE knowledge_xml_snapshots (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  series_id text NOT NULL,
  snapshot_at timestamptz NOT NULL,
  content_digest text NOT NULL,
  sha256 text NOT NULL,
  bytes bigint NOT NULL CHECK (bytes >= 0),
  counts jsonb NOT NULL,
  pins jsonb NOT NULL,
  FOREIGN KEY (workspace_id, series_id) REFERENCES knowledge_xml_series(workspace_id, id),
  UNIQUE (series_id, id)
);

ALTER TABLE knowledge_xml_series ADD FOREIGN KEY (id, head_id) REFERENCES knowledge_xml_snapshots(series_id, id);
CREATE INDEX knowledge_xml_series_workspace_idx ON knowledge_xml_series(workspace_id, profile, id);
CREATE INDEX knowledge_xml_snapshots_series_idx ON knowledge_xml_snapshots(series_id, snapshot_at DESC, id DESC);
