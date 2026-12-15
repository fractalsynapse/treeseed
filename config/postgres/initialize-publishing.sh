#!/bin/sh
set -eu
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 \
  --set publishing_password="$TREESEED_DATABASE_PASSWORD" \
  --set keycloak_password="$KEYCLOAK_DATABASE_PASSWORD" <<'SQL'
CREATE ROLE treeseed LOGIN PASSWORD :'publishing_password';
CREATE ROLE keycloak LOGIN PASSWORD :'keycloak_password';
CREATE DATABASE treeseed OWNER treeseed;
CREATE DATABASE keycloak OWNER keycloak;
REVOKE CONNECT ON DATABASE treeseed FROM PUBLIC;
REVOKE CONNECT ON DATABASE keycloak FROM PUBLIC;
SQL
