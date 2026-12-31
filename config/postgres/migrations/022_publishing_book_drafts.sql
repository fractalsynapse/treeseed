CREATE TABLE publishing_book_drafts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  book_id text,
  base_id text,
  base_number integer,
  related_id text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  outline jsonb NOT NULL,
  saved jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((book_id IS NULL) = (base_id IS NULL)),
  CHECK ((base_id IS NULL) = (base_number IS NULL))
);
CREATE UNIQUE INDEX publishing_book_draft_base
  ON publishing_book_drafts (owner_id, group_id, book_id, base_id)
  WHERE book_id IS NOT NULL AND saved IS NULL;
CREATE INDEX publishing_book_draft_owner
  ON publishing_book_drafts (owner_id, group_id, updated_at DESC);

CREATE TABLE publishing_book_draft_grants (
  draft_id uuid NOT NULL REFERENCES publishing_book_drafts(id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (draft_id, agent_subject)
);
CREATE INDEX publishing_book_draft_grants_subject ON publishing_book_draft_grants (agent_subject, agent_client);
