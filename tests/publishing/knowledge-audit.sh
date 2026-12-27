# Loaded by the single-stack publishing audit after it builds the base image.
mkdir -p "$audit_temp/knowledge-image"
cp "$PWD/tests/publishing/knowledge-audit-profile.yml" "$audit_temp/knowledge-image/cordis.yml"
cp "$PWD/tests/publishing/knowledge-audit-catalog.ts" "$audit_temp/knowledge-image/catalog.ts"
cat > "$audit_temp/knowledge-image/Dockerfile" <<'DOCKER'
ARG BASE
FROM ${BASE}
COPY --chown=node:node cordis.yml catalog.ts /app/profiles/knowledge-audit/
COPY --chown=node:node cordis.yml catalog.ts /app/packages/sdk/dist/profiles/knowledge-audit/
RUN trsd --profile knowledge-audit plugin build && trsd --profile knowledge-audit build
ENV TREESEED_PROFILE=knowledge-audit
DOCKER
docker build --build-arg "BASE=$TREESEED_IMAGE" --tag "$audit_project-knowledge" "$audit_temp/knowledge-image"
TREESEED_IMAGE=$audit_project-knowledge
export TREESEED_IMAGE
cat > "$audit_temp/knowledge-compose.yml" <<EOF_COMPOSE
services:
  app:
    volumes:
      - $audit_temp:/knowledge-audit:ro
EOF_COMPOSE
COMPOSE_FILE=$COMPOSE_FILE:$audit_temp/knowledge-compose.yml
TREESEED_KNOWLEDGE_AUDIT_DIRECTORY=$audit_temp
export COMPOSE_FILE TREESEED_KNOWLEDGE_AUDIT_DIRECTORY
