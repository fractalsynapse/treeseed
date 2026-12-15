CREATE TABLE tree_users (
  id text PRIMARY KEY,
  email text NOT NULL,
  administrator boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX tree_initial_administrator ON tree_users (administrator) WHERE administrator;
CREATE TABLE tree_sessions (
  token text PRIMARY KEY,
  user_id text NOT NULL REFERENCES tree_users(id),
  expires_at timestamptz NOT NULL
);
CREATE TABLE tree_signins (
  token text PRIMARY KEY,
  state text NOT NULL,
  verifier text NOT NULL,
  nonce text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE tree_groups (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE tree_members (
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  user_id text NOT NULL REFERENCES tree_users(id),
  role text NOT NULL CHECK (role IN ('reader', 'editor', 'publisher')),
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE tree_books (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES tree_groups(id)
);
CREATE TABLE tree_editions (
  id uuid PRIMARY KEY,
  book_id uuid NOT NULL REFERENCES tree_books(id),
  number int NOT NULL CHECK (number > 0),
  title text NOT NULL,
  markdown text NOT NULL,
  related uuid REFERENCES tree_editions(id),
  author_id text NOT NULL REFERENCES tree_users(id),
  UNIQUE (book_id, number)
);
CREATE TABLE tree_collections (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  current_release uuid
);
CREATE TABLE tree_releases (
  id uuid PRIMARY KEY,
  collection_id uuid NOT NULL REFERENCES tree_collections(id),
  title text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  manifest jsonb NOT NULL,
  markdown text NOT NULL,
  UNIQUE (collection_id, id)
);
ALTER TABLE tree_collections ADD FOREIGN KEY (id, current_release) REFERENCES tree_releases(collection_id, id);
