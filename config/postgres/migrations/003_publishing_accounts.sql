ALTER TABLE tree_signins ADD COLUMN account_subject text, ADD COLUMN account_session text,
  ADD COLUMN account_editor text CHECK (account_editor IN ('email','password'));

CREATE TABLE publishing_account_sign_in_changes (
  id text PRIMARY KEY,
  identity_id text NOT NULL REFERENCES tree_users(id),
  session_digest text NOT NULL,
  start_key text NOT NULL,
  request_digest text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('email','username','password')),
  proposed_value text,
  provider_snapshot text NOT NULL,
  code_digest text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  state text NOT NULL CHECK (state IN ('sending','pending','delivery_failed','replaced','writing','unconfirmed','saved')),
  confirm_key text,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  saved_at timestamptz,
  single_email_proof boolean NOT NULL DEFAULT false,
  UNIQUE (identity_id,session_digest,start_key)
);
CREATE INDEX publishing_account_history ON publishing_account_sign_in_changes (identity_id,created_at DESC);
