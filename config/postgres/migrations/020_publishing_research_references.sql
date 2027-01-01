CREATE TABLE publishing_research_references (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE,
  locator_key text NOT NULL,
  book_id text NOT NULL,
  edition_id text NOT NULL,
  slug text,
  release_id text,
  section text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, locator_key),
  CHECK ((slug IS NULL) = (release_id IS NULL))
);
CREATE INDEX publishing_research_references_owner
  ON publishing_research_references (owner_id, created_at DESC, id DESC);
