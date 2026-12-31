CREATE TABLE publishing_editorial_reviews (
  edition_id text PRIMARY KEY REFERENCES document_editions(id) ON DELETE CASCADE,
  reviewer_id text NOT NULL REFERENCES tree_users(id),
  requester_id text NOT NULL REFERENCES tree_users(id),
  assignment_id uuid NOT NULL UNIQUE,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'changes-requested', 'approved')),
  note text NOT NULL DEFAULT '',
  decided_at timestamptz,
  CHECK ((status = 'pending') = (decided_at IS NULL))
);

CREATE TABLE publishing_editorial_findings (
  id uuid PRIMARY KEY,
  edition_id text NOT NULL REFERENCES publishing_editorial_reviews(edition_id) ON DELETE CASCADE,
  section text NOT NULL,
  quote text,
  body text NOT NULL,
  author_id text NOT NULL,
  author_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('human', 'agent')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX publishing_editorial_findings_by_edition ON publishing_editorial_findings (edition_id, recorded_at, id);

CREATE TABLE publishing_editorial_grants (
  edition_id text NOT NULL REFERENCES publishing_editorial_reviews(edition_id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  sponsor_id text NOT NULL REFERENCES tree_users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (edition_id, agent_subject, agent_client, sponsor_id)
);

CREATE TABLE publishing_editorial_receipts (
  edition_id text NOT NULL REFERENCES publishing_editorial_reviews(edition_id) ON DELETE CASCADE,
  agent_subject text NOT NULL,
  agent_client text NOT NULL,
  sponsor_id text NOT NULL,
  request_id uuid NOT NULL,
  digest text NOT NULL,
  findings uuid[] NOT NULL,
  PRIMARY KEY (edition_id, agent_subject, agent_client, sponsor_id, request_id)
);

CREATE TABLE publishing_editorial_tasks (
  id uuid PRIMARY KEY,
  edition_id text NOT NULL REFERENCES publishing_editorial_reviews(edition_id) ON DELETE CASCADE,
  recipient_id text NOT NULL REFERENCES tree_users(id),
  kind text NOT NULL CHECK (kind IN ('assigned', 'changes-requested')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX publishing_editorial_tasks_by_recipient ON publishing_editorial_tasks (recipient_id, recorded_at DESC);
CREATE UNIQUE INDEX publishing_editorial_revision_task ON publishing_editorial_tasks (edition_id) WHERE kind='changes-requested';

CREATE VIEW publishing_editorial_active_tasks AS
SELECT t.id, t.recipient_id, t.kind, t.recorded_at, e.id AS edition, e.number,
       e.content->>'title' AS title, e.document_id AS book, b.team_id AS group_id
  FROM publishing_editorial_tasks t
  JOIN publishing_editorial_reviews r ON r.edition_id=t.edition_id
  JOIN document_editions e ON e.id=t.edition_id
  JOIN documents b ON b.id=e.document_id AND b.workspace_id='standalone'
  JOIN tree_users u ON u.id=t.recipient_id
 WHERE (u.administrator OR EXISTS (
          SELECT 1 FROM tree_members m WHERE m.group_id::text=b.team_id AND m.user_id=u.id
            AND (t.kind='assigned' OR m.role IN ('editor','publisher'))))
   AND ((t.kind='assigned' AND r.status='pending' AND r.assignment_id=t.id AND r.reviewer_id=u.id)
        OR (t.kind='changes-requested' AND r.status='changes-requested' AND r.requester_id=u.id AND NOT EXISTS (
          SELECT 1 FROM document_editions next JOIN publishing_editorial_reviews review ON review.edition_id=next.id
           WHERE next.document_id=e.document_id AND next.number>e.number)));

CREATE TABLE publishing_editorial_email (
  task_id uuid PRIMARY KEY REFERENCES publishing_editorial_tasks(id) ON DELETE CASCADE,
  recipient_id text NOT NULL REFERENCES tree_users(id),
  frequency text NOT NULL CHECK (frequency IN ('real-time', 'daily', 'weekly')),
  send_at timestamptz NOT NULL,
  finished_at timestamptz
);
CREATE INDEX publishing_editorial_email_due ON publishing_editorial_email (send_at) WHERE finished_at IS NULL;
