#!/usr/bin/env bash
# Attach a platform archive to the Klynt release published by the Linux job
# and keep SHA256SUMS authoritative. The macOS and Windows jobs run in
# parallel with the Linux build and with each other, so the checksums file is
# re-read, re-uploaded and then re-checked: a concurrent update from the other
# job can overwrite this archive's line, in which case the upload repeats.
set -euo pipefail

archive=$1
: "${RELEASE_TAG:?RELEASE_TAG is required}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"

cd "$(dirname "$archive")"
archive=$(basename "$archive")
deadline=$((SECONDS + 7200))
attempts=10

for attempt in $(seq 1 "$attempts"); do
  rm -f SHA256SUMS
  # The Linux release job publishes in parallel. Wait (bounded) until the
  # release and its checksums exist — a release can briefly lack its assets
  # while they upload — then attach the archive and refresh the checksums.
  until gh release download "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" -p SHA256SUMS -O SHA256SUMS 2>/dev/null; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "::error::Release $RELEASE_TAG (or its SHA256SUMS) was not published within the wait window; $archive was built but not attached."
      exit 1
    fi
    sleep 30
  done
  # Idempotent, so a job retry cannot duplicate lines. Git for Windows prints an
  # OpenSSL-style marker (`<hash> *<name>`) while SHA256SUMS uses `<hash>  <name>`.
  checksum=$(sha256sum "$archive" | sed 's/ \*/  /')
  grep -q "  $archive\$" SHA256SUMS || printf '%s\n' "$checksum" >> SHA256SUMS
  grep "  $archive\$" SHA256SUMS | sha256sum -c -
  gh release upload "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --clobber "$archive" SHA256SUMS
  rm -f SHA256SUMS
  if gh release download "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" -p SHA256SUMS -O SHA256SUMS 2>/dev/null && grep -q "  $archive\$" SHA256SUMS; then
    exit 0
  fi
  echo "Another job refreshed SHA256SUMS concurrently; re-attaching $archive (attempt $attempt of $attempts)."
  sleep 5
done

echo "::error::$archive did not survive in SHA256SUMS after $attempts attempts."
exit 1
