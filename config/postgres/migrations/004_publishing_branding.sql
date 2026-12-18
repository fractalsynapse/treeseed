CREATE TABLE publishing_brand_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL CHECK (revision > 0)
);
INSERT INTO publishing_brand_revision (revision) VALUES (1);
CREATE TABLE publishing_brand_assets (
  workspace_id text NOT NULL,
  asset text NOT NULL CHECK (asset IN ('logo','wordmark','favicon')),
  digest text,
  image bytea,
  brightness numeric,
  contrast numeric,
  PRIMARY KEY (workspace_id, asset),
  CHECK ((digest IS NULL) = (image IS NULL))
);
