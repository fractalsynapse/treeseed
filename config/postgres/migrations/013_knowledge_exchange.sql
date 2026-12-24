CREATE TABLE tree_knowledge_publications (
  id uuid PRIMARY KEY,
  marketplace_origin text NOT NULL,
  workspace_id text NOT NULL REFERENCES workspaces(id),
  source_collection_id text NOT NULL,
  source_release_id text NOT NULL,
  offer jsonb NOT NULL,
  locator jsonb NOT NULL,
  receipt jsonb,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'published', 'failed', 'withdrawn')),
  withdraw_requested boolean NOT NULL DEFAULT false,
  lease_id uuid,
  ready_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (marketplace_origin, workspace_id, source_collection_id, source_release_id)
);

CREATE INDEX tree_knowledge_publication_queue ON tree_knowledge_publications (marketplace_origin, ready_at, id)
  WHERE state='queued' OR (withdraw_requested AND state IN ('published', 'failed'));

CREATE TABLE tree_knowledge_connections (
  id uuid PRIMARY KEY,
  marketplace_origin text NOT NULL,
  workspace_id text NOT NULL REFERENCES workspaces(id),
  group_id text NOT NULL,
  remote_release jsonb NOT NULL
);
CREATE UNIQUE INDEX tree_knowledge_same_pin ON tree_knowledge_connections
  (marketplace_origin, workspace_id, group_id, (remote_release->>'id'));

CREATE TABLE tree_knowledge_imports (
  connection_id uuid PRIMARY KEY REFERENCES tree_knowledge_connections(id),
  review_actor text NOT NULL,
  local_receipt jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);

-- Use the same transaction as the ordinary collection withdrawal.
CREATE FUNCTION tree_knowledge_queue_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tree_knowledge_publications SET withdraw_requested=true, ready_at=now()
   WHERE workspace_id=NEW.workspace_id AND source_release_id=NEW.id AND state<>'withdrawn';
  RETURN NEW;
END;
$$;

CREATE TRIGGER tree_knowledge_queue_withdrawal
AFTER UPDATE OF withdrawn_at ON publications
FOR EACH ROW WHEN (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL)
EXECUTE FUNCTION tree_knowledge_queue_withdrawal();
