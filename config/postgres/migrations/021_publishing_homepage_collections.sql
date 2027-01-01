CREATE TABLE publishing_homepage_collections (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  slugs text[]
);
INSERT INTO publishing_homepage_collections DEFAULT VALUES;
