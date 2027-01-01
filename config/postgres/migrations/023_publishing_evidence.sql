CREATE TABLE publishing_evidence_records (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES tree_groups(id),
  kind text NOT NULL CHECK (kind IN ('source','passage','file','folder')),
  parent_id uuid REFERENCES publishing_evidence_records(id),
  folder_id uuid REFERENCES publishing_evidence_records(id),
  identity text,
  current_revision uuid,
  removed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX publishing_evidence_identity
  ON publishing_evidence_records (group_id,kind,identity)
  WHERE removed_at IS NULL AND identity IS NOT NULL;

CREATE INDEX publishing_evidence_library
  ON publishing_evidence_records (group_id,kind,updated_at DESC,id)
  WHERE removed_at IS NULL;

CREATE TABLE publishing_evidence_revisions (
  id uuid PRIMARY KEY,
  record_id uuid NOT NULL REFERENCES publishing_evidence_records(id),
  data jsonb NOT NULL,
  bytes bytea
);

ALTER TABLE publishing_evidence_records ADD FOREIGN KEY (current_revision) REFERENCES publishing_evidence_revisions(id);
CREATE INDEX publishing_evidence_revisions_record ON publishing_evidence_revisions (record_id);

CREATE TABLE publishing_evidence_uses (
  edition_id text NOT NULL REFERENCES document_editions(id),
  book_id text NOT NULL REFERENCES documents(id),
  source_id uuid NOT NULL REFERENCES publishing_evidence_records(id),
  section_id uuid NOT NULL,
  section_title text NOT NULL,
  PRIMARY KEY (edition_id,source_id,section_id)
);

CREATE INDEX publishing_evidence_uses_source ON publishing_evidence_uses (source_id,edition_id);
