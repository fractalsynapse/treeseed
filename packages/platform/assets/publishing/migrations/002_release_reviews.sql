CREATE TABLE tree_release_reviews (
  id uuid PRIMARY KEY,
  collection_id uuid NOT NULL REFERENCES tree_collections(id),
  reviewer_id text NOT NULL REFERENCES tree_users(id),
  edition_ids uuid[] NOT NULL CHECK (cardinality(edition_ids) BETWEEN 1 AND 100),
  projection_digest text NOT NULL CHECK (length(projection_digest) = 64),
  expires_at timestamptz NOT NULL
);

CREATE INDEX tree_release_reviews_expiry ON tree_release_reviews (expires_at);
