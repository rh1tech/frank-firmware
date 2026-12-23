#!/bin/sh
# Every 15 minutes from rh1's crontab: pull rh1tech/frank-firmware and rebuild
# the catalogue. One run at a time, 12 minutes at most.
# ../env (mode 600) sets GITHUB_TOKEN: read-only, public repositories.
ROOT=/var/www/rh1/data.frank2350.com
[ -f "$ROOT/env" ] && . "$ROOT/env" && export GITHUB_TOKEN
exec 9>"$ROOT/work/.lock"
flock -n 9 || exit 0
{
    git -C "$ROOT/hub" fetch --quiet --depth 1 origin main &&
        git -C "$ROOT/hub" reset --quiet --hard FETCH_HEAD
    timeout 720 node "$ROOT/hub/bin/build.js" "$ROOT/work" "$ROOT/public"
} >>"$ROOT/logs/sync.log" 2>&1
