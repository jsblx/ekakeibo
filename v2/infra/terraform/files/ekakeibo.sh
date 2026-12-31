#!/bin/bash
# The helper of the ekakeibo machine. Called by the deploy workflow (through SSM Run Command) and by
# the owner (in a Session Manager shell, as root). Installed by Terraform as /usr/local/bin/ekakeibo.
#
#   ekakeibo start IMAGE_TAG              pull, replace the app container, remember the tag
#   ekakeibo run IMAGE_TAG COMMAND...     a one-off container with the settings, for the scripts
#   ekakeibo backup [IMAGE_TAG]           a plain dump with the image's backup script, to the bucket
#   ekakeibo status                       the remembered tag and the containers
set -euo pipefail

# REGION, PARAMETER_PATH, REPOSITORY_URL, BUCKET, APP_LOG_GROUP: written by Terraform.
. /etc/ekakeibo/config

STATE=/var/lib/ekakeibo
DUMPS=$STATE/dumps
CA=/etc/ekakeibo/rds-ca.pem
# What the server itself gets. The one-off scripts get every parameter of the path.
SERVER_SETTINGS=(DATABASE_URL GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET PUBLIC_ORIGIN)

usage() {
  sed -n '5,8p' "$0" | cut -c3- >&2
  exit 2
}

# Reads every parameter under the path into the environment of this script, by its last name part.
# Values are never printed.
load_settings() {
  NAMES=()
  local name value
  while IFS= read -r -d '' name && IFS= read -r -d '' value; do
    export "$name=$value"
    NAMES+=("$name")
  done < <(
    aws ssm get-parameters-by-path --region "$REGION" --path "$PARAMETER_PATH" --with-decryption \
      --query 'Parameters[].[Name,Value]' --output json |
      jq -j '.[] | (.[0] | split("/") | last), "\u0000", .[1], "\u0000"'
  )
  export HOST=0.0.0.0 PORT=3000 TRUSTED_PROXIES=1
  # Amazon's certificate bundle, so that sslmode=verify-full works for the driver and for pg_dump and psql.
  export NODE_EXTRA_CA_CERTS=$CA PGSSLROOTCERT=$CA
}

pull() {
  IMAGE="$REPOSITORY_URL:$1"
  aws ecr get-login-password --region "$REGION" |
    docker login --username AWS --password-stdin "${REPOSITORY_URL%%/*}" >/dev/null
  docker pull --quiet "$IMAGE" >/dev/null
}

# "-e NAME" for each name: docker takes the value from this script's environment, so no value is
# on a command line or in a file.
env_flags() {
  local name
  for name in "$@" HOST PORT TRUSTED_PROXIES NODE_EXTRA_CA_CERTS PGSSLROOTCERT; do
    printf -- '-e\n%s\n' "$name"
  done
}

start() {
  local tag=$1 flags
  pull "$tag"
  load_settings
  mapfile -t flags < <(env_flags "${SERVER_SETTINGS[@]}")
  docker rm --force ekakeibo >/dev/null 2>&1 || true
  docker run --detach --name ekakeibo --restart unless-stopped \
    --publish 127.0.0.1:3000:3000 \
    --volume "$CA:$CA:ro" \
    --log-driver awslogs --log-opt "awslogs-region=$REGION" \
    --log-opt "awslogs-group=$APP_LOG_GROUP" --log-opt awslogs-stream=app \
    "${flags[@]}" "$IMAGE" >/dev/null
  echo "$tag" >"$STATE/current-tag"
  echo "Started $IMAGE."
}

# The one-off scripts work as the owner role, so here DATABASE_URL and BACKUP_DATABASE_URL are the
# owner's address; the server's own is SERVER_DATABASE_URL. /dumps holds the newest dump (latest.sql).
run() {
  local tag=$1 flags
  shift
  pull "$tag"
  load_settings
  export SERVER_DATABASE_URL=${DATABASE_URL:-}
  export DATABASE_URL=${OWNER_DATABASE_URL:-} BACKUP_DATABASE_URL=${OWNER_DATABASE_URL:-}
  mapfile -t flags < <(env_flags "${NAMES[@]}" SERVER_DATABASE_URL BACKUP_DATABASE_URL)
  docker run --rm --volume "$CA:$CA:ro" --volume "$DUMPS:/dumps" "${flags[@]}" "$IMAGE" "$@"
}

backup() {
  local tag=${1:-}
  if [ -z "$tag" ]; then
    [ -s "$STATE/current-tag" ] || { echo "No image was started yet: give the tag, ekakeibo backup IMAGE_TAG." >&2; exit 1; }
    tag=$(cat "$STATE/current-tag")
  fi
  local file
  file="ekakeibo-$(date -u +%Y-%m-%dT%H%M%SZ).sql"
  run "$tag" node scripts/backup.ts "/dumps/$file"
  aws s3 cp --region "$REGION" --only-show-errors "$DUMPS/$file" "s3://$BUCKET/dumps/$file"
  # Only the newest dump stays on the machine, for the migration rehearsal.
  mv -f "$DUMPS/$file" "$DUMPS/latest.sql"
  echo "Uploaded s3://$BUCKET/dumps/$file. On the machine: /dumps/latest.sql."
}

case "${1:-}" in
  start) [ $# -eq 2 ] || usage; start "$2" ;;
  run) [ $# -ge 3 ] || usage; shift; run "$@" ;;
  backup) [ $# -le 2 ] || usage; backup "${2:-}" ;;
  status)
    echo "Tag: $(cat "$STATE/current-tag" 2>/dev/null || echo none)"
    docker ps --all --format '{{.Names}}: {{.Image}} ({{.Status}})'
    ;;
  *) usage ;;
esac
