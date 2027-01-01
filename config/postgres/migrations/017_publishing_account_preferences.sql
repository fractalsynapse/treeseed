ALTER TABLE tree_users ADD COLUMN preferred_display_name text
  CHECK (char_length(preferred_display_name) BETWEEN 1 AND 240);

ALTER TABLE publishing_account_sign_in_changes
  ADD COLUMN secondary_email boolean NOT NULL DEFAULT false;

CREATE TABLE publishing_secondary_emails (
  email text PRIMARY KEY CHECK (email = lower(email)),
  owner_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE
);
CREATE INDEX publishing_secondary_emails_owner ON publishing_secondary_emails(owner_id);
