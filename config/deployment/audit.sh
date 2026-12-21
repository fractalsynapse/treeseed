#!/bin/sh
set -eu

suite=${1:?Pass a product audit suite}
shift

audit_begin() {
  audit_product=$1
  uid=$(id -u)
  runtime_dir=/run/user/$uid
  [ -d "$runtime_dir" ] || runtime_dir=/tmp/publishing-platform-audit-$uid
  (umask 077; mkdir -p "$runtime_dir")
  command -v flock >/dev/null || { echo 'The audit requires flock from util-linux.' >&2; exit 1; }
  exec 9>"$runtime_dir/publishing-platform-audit.lock"
  flock -n 9 || { echo 'A publishing platform audit is already running.' >&2; exit 1; }
  active_projects=$(docker ps --format '{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.working_dir"}}')
  running=$(printf '%s\n' "$active_projects" | awk -F '|' -v root="$PWD" -v product="$audit_product" '
    ($1 == product || index($1, product "-") == 1 || $2 == root || index($2, root "/") == 1) && !seen[$1]++ { print $1 }
  ')
  if [ -n "$running" ]; then
    printf 'Stop the running %s projects before starting an audit.\n%s\n' "$audit_product" "$running" >&2
    exit 1
  fi

  if [ -x node_modules/.bin/trsd ]; then
    node_modules/.bin/trsd deployment prepare
  else
    node apps/cli/src/deployment/main.ts prepare
  fi

  audit_project=$audit_product-audit-$$
  audit_extra_project=
  audit_require_unused "$audit_project"
  COMPOSE_FILE="$PWD/compose.yaml"
  COMPOSE_PROJECT_NAME=$audit_project
  export COMPOSE_FILE COMPOSE_PROJECT_NAME

  audit_parent=${2:-${TMPDIR:-/tmp}}
  audit_prefix=${3:-$audit_product-audit}
  mkdir -p "$audit_parent"
  audit_temp=$(mktemp -d "$audit_parent/$audit_prefix.XXXXXX")
  chmod 755 "$audit_temp"
  trap audit_cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
}

audit_require_unused() {
  filter=label=com.docker.compose.project=$1
  resources=$(docker ps -aq --filter "$filter" &&
    docker volume ls -q --filter "$filter" &&
    docker network ls -q --filter "$filter")
  [ -z "$resources" ] || { printf 'Audit project %s already has Docker resources.\n' "$1" >&2; exit 1; }
}

audit_cleanup() {
  result=$?
  trap - EXIT
  if [ -n "$audit_extra_project" ]; then
    docker compose -p "$audit_extra_project" down --volumes --remove-orphans || result=1
  fi
  stack down --volumes --remove-orphans || result=1
  rm -rf -- "$audit_temp" || result=1
  exit "$result"
}

stack() { docker compose -p "$audit_project" "$@"; }

audit_build() {
  if [ -n "$1" ]; then
    docker image inspect "$1" --format '{{.Id}}'
    stack build identity
  else
    stack build app identity
  fi
}

audit_up() {
  stack up --no-build --wait --wait-timeout 150 "$@" || {
    stack logs --no-color --tail 50 >&2
    return 1
  }
}

audit_reset() {
  stack down --volumes --remove-orphans
  audit_up "$@"
}

audit_certificate() {
  directory=$1
  common_name=$2
  alternate_names=$3
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$common_name" \
    -addext "subjectAltName=$alternate_names" \
    -keyout "$directory/proxy.key" -out "$directory/proxy.crt" 2>/dev/null
}

. "$suite"
