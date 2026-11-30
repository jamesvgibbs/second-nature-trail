#!/usr/bin/env bash
# Runs as root via Systems Manager on the single Linux game host.
set -euo pipefail
sha=${1:?commit SHA required}
[[ $sha =~ ^[0-9a-f]{40}$ ]]
exec 9>/run/lock/second-nature-trail.lock
flock -w 120 9
root=/var/lib/second-nature-trail
envfile=/etc/second-nature-trail/game.env
test -s "$envfile"
install -d -m 700 "$root"
install -d -m 700 -o 1000 -g 1000 "$root/data"
repo="$root/source"
if [[ ! -d "$repo/.git" ]]; then
  git init -q "$repo"
  git -C "$repo" remote add origin https://github.com/jamesvgibbs/second-nature-trail.git
fi
git -C "$repo" fetch -q --depth=1 origin main
if [[ $(git -C "$repo" rev-parse FETCH_HEAD) != "$sha" ]]; then
  echo "Superseded by a newer main commit; leaving the running game alone."
  exit 0
fi
git -C "$repo" checkout -q --detach "$sha"
image="second-nature-trail:$sha"
game=second-nature-trail
docker build -q -t "$image" "$repo"
previous=$(docker inspect -f '{{.Image}}' "$game" 2>/dev/null || true)
start_game() {
  docker run -d --name "$game" --restart unless-stopped --stop-timeout 30 \
    --env-file "$envfile" -e DEMO=0 -e COOKIE_SECURE=1 \
    -v "$root/data:/app/data" -p 127.0.0.1:4173:4173 "$1"
}
healthy() {
  for attempt in {1..20}; do
    if curl -fsS --max-time 2 http://127.0.0.1:4173/health >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
if [[ -n "$previous" ]]; then
  docker stop -t 30 "$game"
  docker rm "$game"
fi
if start_game "$image" && healthy; then
  echo "Deployed $sha"
else
  docker rm -f "$game" >/dev/null 2>&1 || true
  if [[ -n "$previous" ]]; then start_game "$previous" && healthy; fi
  exit 1
fi
