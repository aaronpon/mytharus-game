#!/bin/bash
# Mytharus DB + secrets backup: hourly pg_dump (custom format, compressed) with retention.
# Keeps 48 hourly dumps + 30 daily (the 00:xx run of each day). DB is small (~10 MB) — cheap.
set -euo pipefail
DIR=/home/james/mytharus-backups
TS=$(date -u +%Y%m%d-%H%M)
mkdir -p "$DIR/hourly" "$DIR/daily"
sudo -n -u postgres pg_dump -Fc -d mytharus > "$DIR/hourly/mytharus-$TS.dump"
# secrets/config that live outside git (token secret, world envs) — losing these logs everyone out
tar czf "$DIR/hourly/etc-$TS.tgz" -C /home/james/mytharus-game/server data/secret worlds 2>/dev/null || true
# the midnight run also lands in daily/
if [ "$(date -u +%H)" = "00" ]; then cp "$DIR/hourly/mytharus-$TS.dump" "$DIR/daily/"; cp "$DIR/hourly/etc-$TS.tgz" "$DIR/daily/" 2>/dev/null || true; fi
# retention
ls -1t "$DIR/hourly"/mytharus-*.dump 2>/dev/null | tail -n +49 | xargs -r rm -f || true
ls -1t "$DIR/hourly"/etc-*.tgz     2>/dev/null | tail -n +49 | xargs -r rm -f || true
ls -1t "$DIR/daily"/mytharus-*.dump 2>/dev/null | tail -n +31 | xargs -r rm -f || true
ls -1t "$DIR/daily"/etc-*.tgz      2>/dev/null | tail -n +31 | xargs -r rm -f || true
