CREATE TABLE publishing_agent_scope_requests (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  sponsor_id text NOT NULL REFERENCES tree_users(id),
  agent_id text NOT NULL,
  agent_client text NOT NULL,
  agent_name text NOT NULL,
  edition_id text NOT NULL REFERENCES document_editions(id),
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 240),
  one_use boolean NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  decision text CHECK (decision IN ('approved', 'denied')),
  decided_at timestamptz,
  grant_id text UNIQUE REFERENCES agent_grants(id),
  CHECK ((decision IS NULL AND decided_at IS NULL AND grant_id IS NULL)
    OR (decision IS NOT DISTINCT FROM 'denied' AND decided_at IS NOT NULL AND grant_id IS NULL)
    OR (decision IS NOT DISTINCT FROM 'approved' AND decided_at IS NOT NULL AND grant_id IS NOT NULL))
);

CREATE INDEX publishing_agent_requests_sponsor ON publishing_agent_scope_requests(group_id, sponsor_id, requested_at DESC);
CREATE INDEX publishing_agent_requests_agent ON publishing_agent_scope_requests(agent_id, agent_client, group_id);

CREATE TABLE publishing_agent_read_receipts (
  grant_id text PRIMARY KEY REFERENCES agent_grants(id),
  request_key text NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);
