#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
command -v docker >/dev/null && docker compose version >/dev/null || { echo 'Install Docker with Compose first.' >&2; exit 1; }
if [ ! -f .env.managed ]; then
    if [ "$#" -ne 1 ]; then echo 'Usage: scripts/install-managed.sh /absolute/path/to/music'; exit 1; fi
    music=$(cd "$1" && pwd -P)
    case "$music" in *'"'*|*'\'*|*'$'*|*':'*) echo 'Choose a folder without quotes, backslashes, dollar signs or colons.'; exit 1;; esac
    mkdir -p managed-data managed-sources
    umask 077
    code=$(openssl rand -hex 20)
    cat > .env.managed <<ENV
NAVIGLASS_HOST_MUSIC="$music"
NAVIGLASS_UID=$(id -u)
NAVIGLASS_GID=$(id -g)
NAVIGLASS_SETUP_CODE=$code
ENV
fi
docker compose --env-file .env.managed -f compose.managed.yaml up -d --build --wait
printf '\nOpen http://127.0.0.1:8787/management.html\nFirst administrator setup code: '
awk -F= '$1=="NAVIGLASS_SETUP_CODE" {print $2}' .env.managed
