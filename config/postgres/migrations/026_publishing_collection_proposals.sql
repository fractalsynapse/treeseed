CREATE TABLE publishing_collection_proposals (
  collection_id uuid PRIMARY KEY REFERENCES tree_collections(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  base_release_id text REFERENCES publications(id),
  base_withdrawn boolean NOT NULL DEFAULT false,
  editions text[] NOT NULL CHECK (cardinality(editions) BETWEEN 1 AND 100),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (base_release_id IS NOT NULL OR NOT base_withdrawn)
);

CREATE TABLE publishing_collection_proposal_grants (
  collection_id uuid NOT NULL REFERENCES tree_collections(id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  sponsor_id text NOT NULL REFERENCES tree_users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (collection_id, agent_subject, agent_client, sponsor_id)
);
