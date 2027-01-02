#!/bin/sh
# Every 15 minutes from rh1's crontab: pull rh1tech/frank-firmware and rebuild
# the catalogue. One run at a time, 12 minutes at most.
# ../env (mode 600) sets GITHUB_TOKEN: read-only, public repositories.
# It may also set NOTIFY_TOKEN and NOTIFY_REPOS: when the catalogue has
# changed, each of those repositories gets a "firmware-updated"
# repository_dispatch, so the sites that keep a copy refresh it at once
# (their own schedules on GitHub run hours apart). NOTIFY_TOKEN is a
# fine-grained token with "Contents: read and write" on those repositories
# only; without it nothing is sent.
ROOT=/var/www/rh1/data.frank2350.com
[ -f "$ROOT/env" ] && . "$ROOT/env" && export GITHUB_TOKEN
exec 9>"$ROOT/work/.lock"
flock -n 9 || exit 0
{
    git -C "$ROOT/hub" fetch --quiet --depth 1 origin main &&
        git -C "$ROOT/hub" reset --quiet --hard FETCH_HEAD
    timeout 720 node "$ROOT/hub/bin/build.js" "$ROOT/work" "$ROOT/public"

    # the catalogue without the time it was made
    now=$(jq -cS 'del(.generated)' "$ROOT/public/v2/catalog.json" 2>/dev/null | sha256sum | cut -d' ' -f1)
    seen=$(cat "$ROOT/work/.notified" 2>/dev/null)
    if [ -n "$NOTIFY_TOKEN" ] && [ -n "$now" ] && [ "$now" != "$seen" ]; then
        ok=1
        for repo in $NOTIFY_REPOS; do
            code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -X POST \
                -H "Authorization: Bearer $NOTIFY_TOKEN" -H 'Accept: application/vnd.github+json' \
                "https://api.github.com/repos/$repo/dispatches" \
                -d '{"event_type":"firmware-updated","client_payload":{"ref":"main","source_repo":"rh1tech/frank-firmware","source_event":"catalogue"}}')
            echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) notify $repo: HTTP $code"
            [ "$code" = 204 ] || ok=0
        done
        # a failed one is tried again at the next run
        [ "$ok" = 1 ] && echo "$now" >"$ROOT/work/.notified"
    fi
} >>"$ROOT/logs/sync.log" 2>&1
