CREATE TABLE oidc_handoffs (
  scope text NOT NULL,
  state text NOT NULL,
  browser_digest text NOT NULL,
  verifier text NOT NULL,
  nonce text NOT NULL,
  payload jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes'),
  PRIMARY KEY (scope, state),
  UNIQUE (scope, browser_digest)
);
CREATE INDEX oidc_handoffs_expiry ON oidc_handoffs (scope, expires_at);

-- Superseded by the shared single-use handoff store. These rows expire after ten minutes.
DROP TABLE tree_signins;
