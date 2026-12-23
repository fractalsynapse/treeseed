ALTER TABLE document_editions ADD COLUMN content_location jsonb;
ALTER TABLE document_editions ADD CONSTRAINT document_edition_content_location_shape CHECK (
  content_location IS NULL OR (
    jsonb_typeof(content_location) = 'object'
    AND content_location ?& ARRAY['repositoryId','commitSha','path','sha256','byteLength']
  )
);
