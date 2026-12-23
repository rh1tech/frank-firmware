#!/bin/sh
# Install or update data.frank2350.com on rbx1, from the Mac:
#   server/install.sh
# Idempotent. The hub's code and catalog/ come from GitHub (main), so push
# first; only run.sh and the vhost are copied from here.
set -eu
HOST=${HOST:-rbx1}
ROOT=/var/www/rh1/data.frank2350.com
cd "$(dirname "$0")"

scp -q run.sh data.frank2350.com.conf "$HOST:/tmp/"
ssh "$HOST" sh -s <<REMOTE
set -eu
sudo install -d -o rh1 -g rh1 -m 755 $ROOT $ROOT/app $ROOT/work $ROOT/public $ROOT/logs
sudo install -o rh1 -g rh1 -m 755 /tmp/run.sh $ROOT/app/run.sh
sudo install -o root -g root -m 644 /tmp/data.frank2350.com.conf /etc/nginx/vhosts/data.frank2350.com.conf
rm -f /tmp/run.sh /tmp/data.frank2350.com.conf
[ -d $ROOT/hub/.git ] || sudo -u rh1 git clone --quiet --depth 1 https://github.com/rh1tech/frank-firmware.git $ROOT/hub
sudo grep -qs GITHUB_TOKEN $ROOT/env || echo "WARNING: no GITHUB_TOKEN in $ROOT/env: 60 API calls an hour are not enough"
sudo -u rh1 $ROOT/app/run.sh || true
tail -3 $ROOT/logs/sync.log
( sudo crontab -u rh1 -l 2>/dev/null | grep -v 'data.frank2350.com/app/run.sh' || true ; \
  echo "*/15 * * * * $ROOT/app/run.sh" ) | sudo crontab -u rh1 -
sudo nginx -t
sudo systemctl reload nginx
REMOTE
