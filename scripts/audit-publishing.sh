#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
suite=${1:-full}
case "$suite" in
  full|light) ;;
  *) echo 'Use audit:publishing with either full or light.' >&2; exit 2 ;;
esac
uid=$(id -u)
runtime_dir=/run/user/$uid
[ -d "$runtime_dir" ] || runtime_dir=/tmp/teamseed-audit-$uid
(umask 077; mkdir -p "$runtime_dir")
exec 9>"$runtime_dir/teamseed-audit.lock"
if ! flock -n 9; then echo 'A TreeSeed or TeamSeed audit is already running.' >&2; exit 1; fi
active_projects=$(docker ps --format '{{.Label "com.docker.compose.project"}}')
if printf '%s\n' "$active_projects" | grep -Eq '^(treeseed|teamseed)($|-)'; then
  echo 'Stop active TreeSeed and TeamSeed stacks before the disposable audit.' >&2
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
export TREESEED_PORT TREESEED_IDENTITY_PORT TREESEED_MAIL_PORT TREESEED_ADMIN_EMAIL TREESEED_KEYCLOAK_ADMIN_PASSWORD
export TREESEED_DATABASE_PASSWORD TREESEED_KEYCLOAK_PASSWORD TREESEED_POSTGRES_PASSWORD TREESEED_IMAGE
stack() { docker compose -f compose.yaml -p "$project" "$@"; }
trap 'stack down --volumes --remove-orphans' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [ -n "${TREESEED_AUDIT_IMAGE:-}" ]; then
  docker image inspect "$TREESEED_IMAGE" --format '{{.Id}}'
  set -- --no-build
else
  set -- --build
fi
stack up "$@" --wait --wait-timeout 140 || { stack logs --tail 40 app identity postgres; exit 1; }
export TREESEED_ACCEPTANCE_ORIGIN=http://127.0.0.1:$TREESEED_PORT
node --test tests/publishing/smoke.test.mts
if [ "$suite" = light ]; then exit 0; fi
stack exec -T identity bash -euc '
  kcadm=/opt/keycloak/bin/kcadm.sh
  "$kcadm" config credentials --server http://127.0.0.1:8080 --realm master --user local-admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
  for name in admin reader; do
    "$kcadm" create users -r treeseed -s username="$name" -s email="$name@treeseed.local" -s emailVerified=true -s enabled=true -s firstName=Tree -s lastName=Seed
    "$kcadm" set-password -r treeseed --username "$name" --new-password "audit-only-password"
  done
'
node --test tests/publishing/standalone.test.mts || { stack logs --no-color --tail 50 app; exit 1; }
