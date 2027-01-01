CREATE TABLE publishing_notification_rules (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('action-required','book-updated')),
  frequency text NOT NULL CHECK (frequency IN ('real-time','daily','weekly')),
  book_ids text[] CHECK (book_ids IS NULL OR cardinality(book_ids) > 0)
);
CREATE INDEX publishing_notification_rules_owner ON publishing_notification_rules(owner_id);

CREATE TABLE publishing_book_notification_deliveries (
  owner_id text NOT NULL REFERENCES tree_users(id) ON DELETE CASCADE,
  edition_id text NOT NULL,
  book_id text NOT NULL,
  title text NOT NULL,
  group_id text NOT NULL,
  release_id text NOT NULL REFERENCES publications(id),
  send_at timestamptz NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('real-time','daily','weekly')),
  finished_at timestamptz,
  PRIMARY KEY (owner_id, edition_id)
);
CREATE INDEX publishing_book_notifications_due ON publishing_book_notification_deliveries(send_at) WHERE finished_at IS NULL;
