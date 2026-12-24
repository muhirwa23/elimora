#!/bin/sh
# Nightly compressed database dump at 01:30 Kigali time; keeps KEEP_DAYS days of files in ./backups.
set -eu
while true; do
  now=$(TZ=Africa/Kigali date +%H%M)
  if [ "$now" = "0130" ] || [ ! -f /backups/.first-done ]; then
    file="/backups/elimora-$(TZ=Africa/Kigali date +%Y-%m-%d-%H%M).sql.gz"
    if pg_dump -h db -U elimora -d elimora --no-owner | gzip > "$file.tmp"; then
      mv "$file.tmp" "$file"
      touch /backups/.first-done
      echo "backup: wrote $file"
    else
      rm -f "$file.tmp"
      echo "backup: FAILED" >&2
    fi
    find /backups -name 'elimora-*.sql.gz' -mtime +"${KEEP_DAYS:-14}" -delete
    sleep 70
  fi
  sleep 30
done
