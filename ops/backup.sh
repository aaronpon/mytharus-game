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

# ---- OFFSITE copy to Google Cloud Storage (disaster recovery: survives this VM/disk dying) ----
# Inert until ops/gcs-backup.conf exists (git-ignored). That file sets BUCKET + KEYFILE (a service-
# account JSON with Storage Object Admin on the bucket). Bucket-side lifecycle handles GCS retention,
# so we just upload. Never fails the local backup — a GCS outage must not break the whole run.
CONF=/home/james/mytharus-game/ops/gcs-backup.conf
if [ -f "$CONF" ]; then
  # shellcheck disable=SC1090
  . "$CONF"
  if [ -n "${BUCKET:-}" ] && [ -n "${KEYFILE:-}" ] && [ -f "$KEYFILE" ]; then
    ( CLOUDSDK_CORE_DISABLE_PROMPTS=1
      gcloud auth activate-service-account --key-file="$KEYFILE" --quiet
      gcloud storage cp "$DIR/hourly/mytharus-$TS.dump" "gs://$BUCKET/hourly/mytharus-$TS.dump" --quiet
      [ -f "$DIR/hourly/etc-$TS.tgz" ] && gcloud storage cp "$DIR/hourly/etc-$TS.tgz" "gs://$BUCKET/hourly/etc-$TS.tgz" --quiet
      if [ "$(date -u +%H)" = "00" ]; then
        gcloud storage cp "$DIR/hourly/mytharus-$TS.dump" "gs://$BUCKET/daily/mytharus-$TS.dump" --quiet
        [ -f "$DIR/hourly/etc-$TS.tgz" ] && gcloud storage cp "$DIR/hourly/etc-$TS.tgz" "gs://$BUCKET/daily/etc-$TS.tgz" --quiet
      fi
    ) >> "$DIR/gcs-upload.log" 2>&1 || echo "$(date -u +%FT%TZ) GCS upload FAILED (local backup still OK)" >> "$DIR/gcs-upload.log"
  fi
fi
