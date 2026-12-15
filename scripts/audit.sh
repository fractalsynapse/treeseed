#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

# Share the lock across checkouts for this user. Keep its file in place so
# concurrent processes always lock the same inode.
uid=$(id -u)
runtime_dir=/run/user/$uid
[ -d "$runtime_dir" ] || runtime_dir=/tmp/teamseed-audit-$uid
(umask 077; mkdir -p "$runtime_dir")
if ! command -v flock >/dev/null; then
  printf '%s\n' 'Teamseed audits require flock from util-linux.' >&2
  exit 1
fi
exec 9>"$runtime_dir/teamseed-audit.lock"
if ! flock -n 9; then
  printf '%s\n' 'A Teamseed audit is already running on this host.' >&2
  exit 1
fi

active_projects=$(docker ps --format '{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.working_dir"}}')
running=$(printf '%s\n' "$active_projects" | awk -F '|' -v root="$PWD" '
  ($1 ~ /^teamseed($|-)/ || $2 == root || index($2, root "/") == 1) && !seen[$1]++ { print $1 }
')
if [ -n "$running" ]; then
  printf 'Stop the running Teamseed projects before starting an audit.\n%s\n' "$running" >&2
  exit 1
fi

TEAMSEED_AUDIT_PROJECT=teamseed-audit-$$
mode=${1:-}
if { [ "$mode" = founding-visual ] || { [ "$mode" = founding ] && [ "$#" = 1 ]; }; } &&
  { [ -z "${TEAMSEED_FOUNDING_LONG_BYLAWS_FIXTURE:-}" ] || [ ! -r "$TEAMSEED_FOUNDING_LONG_BYLAWS_FIXTURE" ]; }; then
  printf '%s\n' 'Set TEAMSEED_FOUNDING_LONG_BYLAWS_FIXTURE to the readable, exact private Draft 2 file.' >&2
  exit 1
fi
if [ "$mode" = founding-upgrade ]; then
  : "${TEAMSEED_AUDIT_RESTORE_DIR:?Select the retained installation backup}"
  if [ "$#" = 1 ]; then : "${TEAMSEED_FOUNDING_LONG_BYLAWS_FIXTURE:?Select the exact founding bylaws backup}"; fi
  for database in teamseed keycloak; do test -s "$TEAMSEED_AUDIT_RESTORE_DIR/$database.dump"; done
fi

check_project_available() {
  filter=label=com.docker.compose.project=$1
  resources=$(docker ps -aq --filter "$filter" &&
    docker volume ls -q --filter "$filter" &&
    docker network ls -q --filter "$filter")
  if [ -n "$resources" ]; then
    printf 'Audit project %s already has Docker resources.\n' "$1" >&2
    exit 1
  fi
}
check_project_available "$TEAMSEED_AUDIT_PROJECT"
restored_project=
if [ "$mode" = export-recovery ] || [ "$mode" = phase-1-rollback ] || [ "$mode" = project-upgrade ] || [ "$mode" = knowledge-xml-upgrade ]; then
  restored_project=$TEAMSEED_AUDIT_PROJECT-restored
  check_project_available "$restored_project"
fi
COMPOSE_FILE="$PWD/compose.compat.yaml"
fixture_dir=
baseline_image=
historical_dir=
COMPOSE_PROJECT_NAME=$TEAMSEED_AUDIT_PROJECT
TEAMSEED_PORT=${TEAMSEED_AUDIT_PORT:-14324}
TEAMSEED_IDENTITY_PORT=${TEAMSEED_AUDIT_IDENTITY_PORT:-18087}
TEAMSEED_MAIL_PORT=${TEAMSEED_AUDIT_MAIL_PORT:-18088}
TEAMSEED_ACCEPTANCE_PROJECT=$TEAMSEED_AUDIT_PROJECT
TEAMSEED_ACCEPTANCE_ORIGIN=http://127.0.0.1:$TEAMSEED_PORT
TEAMSEED_ACCEPTANCE_ISSUER=http://127.0.0.1:$TEAMSEED_IDENTITY_PORT/realms/teamseed
TEAMSEED_ACCEPTANCE_MAIL=http://127.0.0.1:$TEAMSEED_MAIL_PORT
TEAMSEED_PREPARED_SANDBOX=0
if [ "$mode" = neutral ] || [ "$mode" = neutral-visual ] || [ "$mode" = historical-xml ] || [ "$mode" = founding ] || [ "$mode" = founding-visual ] || [ "$mode" = founding-provider-visual ] || [ "$mode" = founding-upgrade ]; then
  if [ "$mode" = neutral ] || [ "$mode" = neutral-visual ]; then TEAMSEED_PREPARED_SANDBOX=1; fi
  TEAMSEED_ORGANIZATION_NAME=${TEAMSEED_ORGANIZATION_NAME:-Riverbend Cooperative}
  export TEAMSEED_ORGANIZATION_NAME
else
  deployment_checkout=$(cd "${TEAMSEED_WEBSITE_CHECKOUT:-../fractalsynapse-website}" && pwd)
  FRACTAL_SYNAPSE_DEPLOYMENT_DIR=$deployment_checkout/deployment/fractal-synapse
  FRACTAL_SYNAPSE_PRIMARY_REALM=$FRACTAL_SYNAPSE_DEPLOYMENT_DIR/keycloak/teamseed-realm.json
  FRACTAL_SYNAPSE_WORDMARK_FILE=$deployment_checkout/docs/mockups/assets/fractalsynapse-wordmark.png
  TEAMSEED_DEMO_WORKSPACE_ID=ws_fractal_synapse
  TEAMSEED_DEMO_ACCOUNTS_CONTAINER_FILE=/app/deployment/fractal-synapse/fixtures/demo-accounts.json
  TEAMSEED_DEMO_ACCOUNTS_FILE=$FRACTAL_SYNAPSE_DEPLOYMENT_DIR/fixtures/demo-accounts.json
  TEAMSEED_DEMO_FIXTURE_FILE=$FRACTAL_SYNAPSE_DEPLOYMENT_DIR/fixtures/supplier-onboarding.json
  TEAMSEED_DEMO_PUBLIC_EDITIONS_FILE=$FRACTAL_SYNAPSE_DEPLOYMENT_DIR/fixtures/fractal-synapse-public-editions.json
  export FRACTAL_SYNAPSE_DEPLOYMENT_DIR FRACTAL_SYNAPSE_PRIMARY_REALM FRACTAL_SYNAPSE_WORDMARK_FILE TEAMSEED_DEMO_WORKSPACE_ID
  export TEAMSEED_DEMO_ACCOUNTS_CONTAINER_FILE TEAMSEED_DEMO_ACCOUNTS_FILE TEAMSEED_DEMO_FIXTURE_FILE TEAMSEED_DEMO_PUBLIC_EDITIONS_FILE
  COMPOSE_FILE="$COMPOSE_FILE:$FRACTAL_SYNAPSE_DEPLOYMENT_DIR/teamseed.compose.yaml"
fi
export TEAMSEED_AUDIT_PROJECT TEAMSEED_PORT TEAMSEED_IDENTITY_PORT TEAMSEED_MAIL_PORT
export TEAMSEED_ACCEPTANCE_PROJECT TEAMSEED_ACCEPTANCE_ORIGIN TEAMSEED_ACCEPTANCE_ISSUER TEAMSEED_ACCEPTANCE_MAIL
export COMPOSE_FILE COMPOSE_PROJECT_NAME TEAMSEED_PREPARED_SANDBOX

stack() { docker compose -p "$TEAMSEED_AUDIT_PROJECT" "$@"; }

package_integration() {
  stack run --rm -e TEAMSEED_ISOLATED_ACCEPTANCE=1 \
    -v "$PWD/tests/fixtures:/app/tests/fixtures:ro" app npm run test:integration
}

cleanup() {
  result=$?
  trap - EXIT
  if [ -n "$restored_project" ]; then
    docker compose -p "$restored_project" down --volumes --remove-orphans || result=1
  fi
  stack down --volumes --remove-orphans || result=1
  if [ -n "$historical_dir" ]; then
    rm -f "$historical_dir/source.xml" "$historical_dir/source.json"
    rmdir "$historical_dir" || result=1
  fi
  if [ -n "$baseline_image" ]; then docker image rm "$baseline_image" || result=1; fi
  if [ -n "$fixture_dir" ]; then
    rm -f "$fixture_dir/compose.json" "$fixture_dir/website-compose.json" "$fixture_dir/profile-names.json" "$fixture_dir/profile-names.next" \
      "$fixture_dir/reference-time.txt" "$fixture_dir/reference-time.next" "$fixture_dir/baseline-compose.json"
    rmdir "$fixture_dir" || result=1
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [ "$mode" = visual ] || [ "$mode" = neutral-visual ] || [ "$mode" = phase-4-website ] || [ "$mode" = phase-5-website-upgrade ] ||
  [ "$mode" = founding ] || [ "$mode" = historical-xml ] ||
  [ "$mode" = phase-1-upgrade ] || [ "$mode" = phase-1-rollback ]; then
  mkdir -p .teamseed
  fixture_dir=$(mktemp -d "$PWD/.teamseed/audit-fixtures.XXXXXX")
  chmod 755 "$fixture_dir"
  printf '{}\n' > "$fixture_dir/profile-names.json"
  touch "$fixture_dir/reference-time.txt"
  chmod 644 "$fixture_dir/profile-names.json" "$fixture_dir/reference-time.txt"
  node scripts/audit-compose.ts fixtures "$fixture_dir" > "$fixture_dir/compose.json"
  COMPOSE_FILE="$COMPOSE_FILE:$fixture_dir/compose.json"
  export TEAMSEED_AUDIT_PROFILE_DIR="$fixture_dir"
fi

if [ "$mode" = phase-4-website ] || [ "$mode" = phase-5-website-upgrade ]; then
  if [ -n "$(docker ps -q --filter label=com.docker.compose.service=website)" ]; then
    printf '%s\n' 'Stop the running Fractal Synapse website before starting an integrated audit.' >&2
    exit 1
  fi
  website_root=$(cd "${TEAMSEED_WEBSITE_CHECKOUT:-../fractalsynapse-website}" && pwd)
  test -f "$website_root/compose.yaml"
  WEBSITE_PORT=${TEAMSEED_AUDIT_WEBSITE_PORT:-14325}
  WEBSITE_MAIL_PORT=${TEAMSEED_AUDIT_WEBSITE_MAIL_PORT:-18089}
  WEBSITE_ORIGIN=http://127.0.0.1:$WEBSITE_PORT
  WEBSITE_ACCEPTANCE_MAIL=http://127.0.0.1:$WEBSITE_MAIL_PORT
  TEAMSEED_PUBLIC_API_ORIGIN=http://app:4321
  TEAMSEED_BROWSER_ORIGIN=$TEAMSEED_ACCEPTANCE_ORIGIN
  TEAMSEED_PUBLIC_READER_ORIGIN=$WEBSITE_ORIGIN
  TEAMSEED_WEBSITE_AUDIT=1
  export WEBSITE_PORT WEBSITE_MAIL_PORT WEBSITE_ORIGIN WEBSITE_ACCEPTANCE_MAIL
  export TEAMSEED_PUBLIC_API_ORIGIN TEAMSEED_BROWSER_ORIGIN TEAMSEED_PUBLIC_READER_ORIGIN TEAMSEED_WEBSITE_AUDIT
  node scripts/audit-compose.ts website "$COMPOSE_FILE" "$website_root/compose.yaml" > "$fixture_dir/website-compose.json"
  COMPOSE_FILE="$fixture_dir/website-compose.json"
fi

stack build app identity
case "$mode" in
  visual)
    shift
    stack up --wait --wait-timeout 150
    node tests/visual/run.mts "$@"
    ;;
  lifecycle)
    sh tests/acceptance/compose-lifecycle.sh
    ;;
  project-upgrade)
    baseline_image=$TEAMSEED_AUDIT_PROJECT:project-baseline
    git archive 2272e96a04b7c924b20befdf06fa517e3e1a7ada | docker build --tag "$baseline_image" -
    TEAMSEED_PROJECT_BASELINE_IMAGE=$baseline_image TEAMSEED_PROJECT_RESTORE=$restored_project \
      node --test tests/acceptance/project-upgrade.test.ts
    ;;
  knowledge-xml-upgrade)
    : "${TEAMSEED_XML_RELEASE_BASELINE:?Select the previous Teamseed release commit}"
    baseline_revision=$(git rev-parse --verify "$TEAMSEED_XML_RELEASE_BASELINE^{commit}")
    baseline_image=$TEAMSEED_AUDIT_PROJECT:xml-baseline
    git archive "$baseline_revision" | docker build --tag "$baseline_image" -
    TEAMSEED_XML_BASELINE_IMAGE=$baseline_image TEAMSEED_XML_RESTORE_PROJECT=$restored_project \
      node --test tests/acceptance/knowledge-xml-upgrade.test.mts
    ;;
  export-recovery)
    sh tests/acceptance/export-recovery.sh
    ;;
  phase-1-upgrade|phase-1-rollback|phase-5-website-upgrade)
    if [ "$mode" = phase-5-website-upgrade ]; then stack build website; fi
    printf '%s\n' '{"services":{"migrate":{"command":["node","scripts/prepare-local.ts"]}}}' > "$fixture_dir/baseline-compose.json"
    image=$TEAMSEED_AUDIT_PROJECT:phase-1-baseline
    git archive c30e6c759860bc5a48fae444aeb08d3510f62d31 | docker build --tag "$image" -
    baseline_image=$image
    TEAMSEED_UPGRADE_BASELINE_IMAGE=$baseline_image TEAMSEED_UPGRADE_RESTORE_PROJECT=$restored_project \
      TEAMSEED_UPGRADE_BASELINE_COMPOSE="$COMPOSE_FILE:$fixture_dir/baseline-compose.json" \
      node --test tests/acceptance/profile-upgrade.test.ts
    ;;
  phase-4-website)
    shift
    stack build website
    if [ -n "${TEAMSEED_AUDIT_RESTORE_DIR:-}" ]; then
      sh tests/acceptance/restore-branding-backup.sh
    fi
    if ! stack up --wait --wait-timeout 150; then
      stack logs --no-color --tail 35 website-db website-migrate website >&2
      exit 1
    fi
    if [ "$#" -gt 0 ]; then
      "$@"
    else
      node --test --test-concurrency=1 tests/acceptance/website-split.test.mts tests/acceptance/branding-settings.test.mts tests/acceptance/branding-sign-in.visual.test.mts
      stack exec -T -e TEAMSEED_ISOLATED_ACCEPTANCE=1 website node --test packages/inquiries/tests/intake.integration.test.ts
      (
        cd "$website_root"
        recovery_check=tests/visual/website-recovery.mts
        if [ ! -f "$recovery_check" ]; then recovery_check=tests/visual/website-recovery.mjs; fi
        npm run test:acceptance:browser && node "$recovery_check"
      )
    fi
    ;;
  neutral|neutral-visual)
    shift
    stack up --wait --wait-timeout 150
    if [ "$#" -gt 0 ]; then "$@"; else node --test tests/acceptance/neutral-installation.test.ts; fi
    ;;
  founding-upgrade)
    stack up --wait --wait-timeout 120 postgres
    for database in teamseed keycloak; do
      stack exec -T postgres pg_restore --exit-on-error --clean --if-exists -U postgres -d "$database" < "$TEAMSEED_AUDIT_RESTORE_DIR/$database.dump"
    done
    stack up --wait --wait-timeout 150
    shift
    if [ "$#" -gt 0 ]; then "$@"; else node --test tests/acceptance/founding-upgrade.test.mts; fi
    ;;
  historical-xml)
    historical_dir=$(mktemp -d)
    TEAMSEED_HISTORICAL_AUDIT_DIR=$historical_dir
    export TEAMSEED_HISTORICAL_AUDIT_DIR
    stack up --wait --wait-timeout 150
    node --test --test-concurrency=1 tests/acceptance/founding-knowledge-xml.test.mts
    for mode in recovery test_copy; do
      stack down --volumes --remove-orphans
      stack up --wait --wait-timeout 150
      TEAMSEED_HISTORICAL_RESTORE_MODE=$mode node --test --test-concurrency=1 tests/acceptance/historical-restore.test.mts
    done
    ;;
  founding|founding-visual|founding-provider-visual)
    shift
    if [ "$mode" = founding-visual ]; then export TEAMSEED_FOUNDING_REDESIGN_VISUAL=gate; fi
    if [ "$mode" = founding-provider-visual ]; then export TEAMSEED_FOUNDING_VISUAL=gate; fi
    stack up --wait --wait-timeout 150
    if [ "$#" -gt 0 ]; then "$@";
    elif [ "$mode" = founding-provider-visual ]; then node --test tests/acceptance/founding-provider.test.mts;
    else
      node --test --test-concurrency=1 tests/acceptance/founding-welcome.test.mts tests/acceptance/founding-provider.test.mts
      node --test tests/acceptance/founding-redesign.test.mts
    fi
    ;;
  integration)
    stack up --wait --wait-timeout 150
    package_integration
    ;;
  *)
    stack up --wait --wait-timeout 150
    if [ "$#" -gt 0 ]; then
      "$@"
    else
      npm run test:acceptance:http
      npm run test:acceptance:browser -- --workers=1
      package_integration
    fi
    ;;
esac
