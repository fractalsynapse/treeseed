CREATE TABLE publishing_group_invitations (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('reader', 'editor', 'publisher')),
  subject text,
  delivery text NOT NULL DEFAULT 'queued' CHECK (delivery IN ('queued', 'sent', 'existing_account', 'needs_review')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  closed_at timestamptz,
  accepted_by text REFERENCES tree_users(id),
  CHECK (accepted_by IS NULL OR closed_at IS NOT NULL)
);
CREATE UNIQUE INDEX publishing_group_invitation_pending
  ON publishing_group_invitations (group_id, email) WHERE closed_at IS NULL;
