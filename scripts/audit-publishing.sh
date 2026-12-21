#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
suite=${1:-full}
case "$suite" in
  full|light|accounts|workspace-access|backup-source|backup-restore) ;;
  *) echo 'Use audit:publishing with full, light, accounts, workspace-access, backup-source, or backup-restore.' >&2; exit 2 ;;
esac
uid=$(id -u)
runtime_dir=/run/user/$uid
[ -d "$runtime_dir" ] || runtime_dir=/tmp/publishing-platform-audit-$uid
(umask 077; mkdir -p "$runtime_dir")
exec 9>"$runtime_dir/publishing-platform-audit.lock"
if ! flock -n 9; then echo 'A publishing platform audit is already running.' >&2; exit 1; fi
active_projects=$(docker ps --format '{{.Label "com.docker.compose.project"}}')
if printf '%s\n' "$active_projects" | grep -Eq '^treeseed($|-)'; then
  echo 'Stop the active TreeSeed stack before the disposable audit.' >&2
  exit 1
fi
project=treeseed-audit-$$
TREESEED_PORT=${TREESEED_AUDIT_PORT:-24324}
TREESEED_IDENTITY_PORT=${TREESEED_AUDIT_IDENTITY_PORT:-28087}
TREESEED_MAIL_PORT=${TREESEED_AUDIT_MAIL_PORT:-28088}
TREESEED_ADMIN_EMAIL=admin@treeseed.local
TREESEED_KEYCLOAK_ADMIN_PASSWORD=local-keycloak-admin
TREESEED_DATABASE_PASSWORD=local-treeseed-database
TREESEED_KEYCLOAK_PASSWORD=local-keycloak-database
TREESEED_POSTGRES_PASSWORD=local-postgres-admin
TREESEED_IMAGE=${TREESEED_AUDIT_IMAGE:-treeseed-local:development}
TREESEED_OIDC_BROKERS='
audit:
  issuer: https://broker.example.test/realms/audit
  clientId: tree-audit
  credentialRef: audit-credential
  label: Audit identity broker
'
export TREESEED_OIDC_BROKERS
export TREESEED_PORT TREESEED_IDENTITY_PORT TREESEED_MAIL_PORT TREESEED_ADMIN_EMAIL TREESEED_KEYCLOAK_ADMIN_PASSWORD
export TREESEED_DATABASE_PASSWORD TREESEED_KEYCLOAK_PASSWORD TREESEED_POSTGRES_PASSWORD TREESEED_IMAGE
stack() { docker compose -f compose.yaml -p "$project" "$@"; }
transfer_fixtures=
case "$suite" in
  backup-source|backup-restore)
    test -d "${TREESEED_TRANSFER_FIXTURES:?Select a directory to keep the backup rehearsal files.}"
    if [ "$suite" = backup-restore ]; then test -r "$TREESEED_TRANSFER_FIXTURES/backup.xml"; fi
    ;;
  *)
    transfer_fixtures=$(mktemp -d)
    TREESEED_TRANSFER_FIXTURES=$transfer_fixtures
    ;;
esac
export TREESEED_TRANSFER_FIXTURES
trap 'stack down --volumes --remove-orphans; if [ -n "$transfer_fixtures" ]; then rm -rf -- "$transfer_fixtures"; fi' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [ -n "${TREESEED_AUDIT_IMAGE:-}" ]; then
  docker image inspect "$TREESEED_IMAGE" --format '{{.Id}}'
  stack build identity
  set -- --no-build
else
  set -- --build
fi
stack up "$@" --wait --wait-timeout 140 || { stack logs --tail 40 app identity postgres; exit 1; }
export TREESEED_ACCEPTANCE_PROJECT=$project
export TREESEED_ACCEPTANCE_ORIGIN=http://127.0.0.1:$TREESEED_PORT
export TREESEED_ACCEPTANCE_IDENTITY_ORIGIN=http://127.0.0.1:$TREESEED_IDENTITY_PORT
export TREESEED_ACCEPTANCE_MAIL_ORIGIN=http://127.0.0.1:$TREESEED_MAIL_PORT
node --test tests/publishing/smoke.test.mts
if [ "$suite" = light ]; then exit 0; fi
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
seed_users
run_transfer() {
  TREESEED_TRANSFER_STAGE=$1 node --test tests/publishing/transfers.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
}
if [ "$suite" = backup-source ]; then
  node --test tests/publishing/standalone.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
  run_transfer source
  exit 0
fi
if [ "$suite" = backup-restore ]; then
  run_transfer recovery
  stack down --volumes --remove-orphans
  stack up --no-build --wait --wait-timeout 140
  seed_users
  run_transfer test-copy
  exit 0
fi
node --test tests/publishing/account.test.mts || { stack logs --no-color --tail 35 app; exit 1; }
if [ "$suite" = accounts ]; then exit 0; fi
node --test tests/publishing/workspace-access.test.mts || { stack logs --no-color --tail 50 app identity; exit 1; }
if [ "$suite" = workspace-access ]; then exit 0; fi
node --test tests/publishing/standalone.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
if [ -n "${TREESEED_MOCKUP_DIRECTORY:-}" ]; then
  node --test tests/publishing/page-states.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
fi
run_transfer source
for mode in recovery test-copy; do
  stack down --volumes --remove-orphans
  stack up --no-build --wait --wait-timeout 140
  seed_users
  run_transfer "$mode"
done
