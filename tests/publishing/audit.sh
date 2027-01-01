#!/bin/sh
set -eu
publishing_suite=${1:-full}
case "$publishing_suite" in
  full|light|accounts|agent-access|drafts|evidence|editorial|proposals|approvals|dispositions|preservation|preservation-source|discovery|workspace-access|backup-source|backup-restore|knowledge) ;;
  *) echo 'Use audit:publishing with full, light, accounts, agent-access, drafts, evidence, editorial, proposals, approvals, dispositions, preservation, preservation-source, discovery, workspace-access, backup-source, backup-restore, or knowledge.' >&2; exit 2 ;;
esac
audit_begin treeseed
TREESEED_PORT=${TREESEED_AUDIT_PORT:-24324}
TREESEED_IDENTITY_PORT=${TREESEED_AUDIT_IDENTITY_PORT:-28087}
TREESEED_MAIL_PORT=${TREESEED_AUDIT_MAIL_PORT:-28088}
TREESEED_ADMIN_EMAIL=admin@treeseed.local
TREESEED_KEYCLOAK_ADMIN_PASSWORD=local-keycloak-admin
TREESEED_DATABASE_PASSWORD=local-treeseed-database
TREESEED_KEYCLOAK_PASSWORD=local-keycloak-database
TREESEED_POSTGRES_PASSWORD=local-postgres-admin
TREESEED_IMAGE=${TREESEED_AUDIT_IMAGE:-treeseed-local:development}
TREESEED_MCP_AGENTS=
TREESEED_OIDC_BROKERS='
audit:
  issuer: https://broker.example.test/realms/audit
  clientId: tree-audit
  credentialRef: audit-credential
  label: Audit identity broker
'
export TREESEED_OIDC_BROKERS TREESEED_MCP_AGENTS
export TREESEED_PORT TREESEED_IDENTITY_PORT TREESEED_MAIL_PORT TREESEED_ADMIN_EMAIL TREESEED_KEYCLOAK_ADMIN_PASSWORD
export TREESEED_DATABASE_PASSWORD TREESEED_KEYCLOAK_PASSWORD TREESEED_POSTGRES_PASSWORD TREESEED_IMAGE
case "$publishing_suite" in
  backup-source|backup-restore)
    test -d "${TREESEED_TRANSFER_FIXTURES:?Select a directory to keep the backup rehearsal files.}"
    if [ "$publishing_suite" = backup-restore ]; then test -r "$TREESEED_TRANSFER_FIXTURES/backup.xml"; fi
    ;;
  *) TREESEED_TRANSFER_FIXTURES=$audit_temp ;;
esac
export TREESEED_TRANSFER_FIXTURES
audit_build "${TREESEED_AUDIT_IMAGE:-}"
if [ "$publishing_suite" = knowledge ]; then
  . "$PWD/tests/publishing/knowledge-audit.sh"
fi
export TREESEED_ACCEPTANCE_PROJECT=$audit_project
export TREESEED_ACCEPTANCE_ORIGIN=http://127.0.0.1:$TREESEED_PORT
export TREESEED_ACCEPTANCE_IDENTITY_ORIGIN=http://127.0.0.1:$TREESEED_IDENTITY_PORT
export TREESEED_ACCEPTANCE_MAIL_ORIGIN=http://127.0.0.1:$TREESEED_MAIL_PORT

seed_users() {
  stack exec -T -e "TREESEED_SEED_PROVIDER_REVIEW=${TREESEED_MOCKUP_DIRECTORY:+1}" identity bash -euc '
  kcadm=/opt/keycloak/bin/kcadm.sh
  "$kcadm" config credentials --server http://127.0.0.1:8080 --realm master --user local-admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
  for name in admin reader account invitation-control; do
    "$kcadm" create users -r treeseed -s username="$name" -s email="$name@treeseed.local" -s emailVerified=true -s enabled=true -s firstName=Tree -s lastName=Seed
    "$kcadm" set-password -r treeseed --username "$name" --new-password "audit-only-password"
  done
  if [ "${TREESEED_SEED_PROVIDER_REVIEW:-0}" = 1 ]; then
    "$kcadm" create users -r treeseed -s username=verify -s email=verify@treeseed.local -s emailVerified=false -s enabled=true -s firstName=Tree -s lastName=Seed
    "$kcadm" set-password -r treeseed --username verify --new-password "audit-only-password"
    "$kcadm" create users -r treeseed -s username=temporary -s email=temporary@treeseed.local -s emailVerified=true -s enabled=true -s firstName=Tree -s lastName=Seed
    "$kcadm" set-password -r treeseed --username temporary --new-password "audit-only-password" --temporary
  fi
'
}
if [ "$publishing_suite" = preservation ] || [ "$publishing_suite" = preservation-source ]; then
  export TREESEED_AUDIT_AGENT_SPONSOR=admin
  run_preservation() {
    audit_up postgres identity mail
    seed_users
    TREESEED_MCP_AGENTS=$(node tests/publishing/setup-agent-access.mts)
    export TREESEED_MCP_AGENTS
    audit_up
    TREESEED_PRESERVATION_STAGE=$1 node --test tests/publishing/preservation.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
  }
  run_preservation source
  if [ "$publishing_suite" = preservation-source ]; then exit 0; fi
  for stage in recovery test-copy; do
    stack down --volumes --remove-orphans
    run_preservation "$stage"
  done
  exit 0
fi
if [ "$publishing_suite" = agent-access ] || [ "$publishing_suite" = drafts ] || [ "$publishing_suite" = evidence ] || [ "$publishing_suite" = editorial ] || [ "$publishing_suite" = proposals ] || [ "$publishing_suite" = approvals ] || [ "$publishing_suite" = dispositions ]; then
  audit_up postgres identity mail
  seed_users
  TREESEED_MCP_AGENTS=$(node tests/publishing/setup-agent-access.mts)
  export TREESEED_MCP_AGENTS
  audit_up
  node --test "tests/publishing/$publishing_suite.test.mts" || { stack logs --no-color --tail 50 app; exit 1; }
  exit 0
fi
audit_up
node --test tests/publishing/smoke.test.mts
if [ "$publishing_suite" = light ]; then exit 0; fi
stack run --rm --no-deps -e TREESEED_ISOLATED_ACCEPTANCE=1 \
  -v "$PWD/packages/runtime:/app/packages/runtime:ro" \
  app node --test packages/runtime/tests/idempotency.integration.test.ts
seed_users
if [ "$publishing_suite" = discovery ]; then
  node --test tests/publishing/discovery.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
  exit 0
fi
if [ "$publishing_suite" = knowledge ]; then
  node --test tests/publishing/knowledge-browser.test.ts || { stack logs --no-color --tail 50 app; exit 1; }
  exit 0
fi
run_transfer() {
  TREESEED_TRANSFER_STAGE=$1 node --test tests/publishing/transfers.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
}
if [ "$publishing_suite" = backup-source ]; then
  node --test tests/publishing/standalone.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
  run_transfer source
  exit 0
fi
if [ "$publishing_suite" = backup-restore ]; then
  run_transfer recovery
  audit_reset
  seed_users
  run_transfer test-copy
  exit 0
fi
node --test tests/publishing/account.test.mts || { stack logs --no-color --tail 35 app; exit 1; }
if [ "$publishing_suite" = accounts ]; then exit 0; fi
node --test tests/publishing/workspace-access.test.mts || { stack logs --no-color --tail 50 app identity; exit 1; }
if [ "$publishing_suite" = workspace-access ]; then exit 0; fi
node --test tests/publishing/standalone.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
if [ -n "${TREESEED_MOCKUP_DIRECTORY:-}" ]; then
  node --test tests/publishing/page-states.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
fi
run_transfer source
for mode in recovery test-copy; do
  audit_reset
  seed_users
  run_transfer "$mode"
done
