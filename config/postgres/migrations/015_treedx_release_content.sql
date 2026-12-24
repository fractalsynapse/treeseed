ALTER TABLE publications ADD COLUMN payload_location jsonb;
ALTER TABLE publications ADD CONSTRAINT publication_payload_location_shape CHECK (
  payload_location IS NULL OR (
    jsonb_typeof(payload_location) = 'object'
    AND payload_location ?& ARRAY['repositoryId','commitSha','path','sha256','byteLength']
  )
);
