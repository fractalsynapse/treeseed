CREATE TABLE publishing_notice_preferences (
  workspace_id text NOT NULL,
  participant_id text NOT NULL REFERENCES tree_users(id),
  enabled_topics text[] NOT NULL,
  PRIMARY KEY (workspace_id,participant_id)
);

CREATE TABLE publishing_notice_reads (
  event_id text NOT NULL REFERENCES publication_audit(id),
  participant_id text NOT NULL REFERENCES tree_users(id),
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id,participant_id)
);
