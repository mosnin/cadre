#!/usr/bin/env bash
# The installer refuses a downloaded file whose SHA-256 is not the one the download host lists.
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
src="$root/install-images.sh"
fail_test() { echo "FAIL: $*" >&2; exit 1; }
grep -Fq 'does not match its published checksum' "$src" || fail_test "missing checksum check"
grep -Fq 'https://downloads.cadre.example/install/current' "$src" || fail_test "missing CI placeholder"
grep -Fq 'raw.githubusercontent.com' "$src" && fail_test "installer still downloads from GitHub"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/host" "$work/out"
printf 'services: {}\n' > "$work/host/docker-compose.images.yml"
printf 'POSTGRES_PASSWORD=\n' > "$work/host/.env.images.example"
(cd "$work/host" && sha256sum docker-compose.images.yml .env.images.example > SHA256SUMS)

functions="$(awk '
  /^expected_sha256\(\) \{/ || /^download\(\) \{/ { p=1 }
  p { print }
  p && /^\}/ { p=0 }
' "$src")"

run_download() {
  (
    cd "$work/out"
    rm -f docker-compose.images.yml .env.images.example
    DOWNLOAD_BASE="https://downloads.cadre.example/install/test"
    CHECKSUMS_FILE="SHA256SUMS"
    skip_existing=false
    temporary_file=""
    checksums_file=""
    fail() { echo "refused: $*"; exit 1; }
    sha256_of() { sha256sum -- "$1" | awk '{print $1}'; }
    curl_download() { cp -- "$work/host/${1##*/}" "$2"; }
    eval "$functions"
    download "$1"
    rm -f "$checksums_file"
  )
}

run_download docker-compose.images.yml >/dev/null || fail_test "matching file was refused"
[[ -f "$work/out/docker-compose.images.yml" ]] || fail_test "verified file was not kept"

printf 'tampered\n' >> "$work/host/.env.images.example"
output="$(run_download .env.images.example || true)"
[[ "$output" == *"does not match its published checksum"* ]] || fail_test "tampered file accepted"
[[ ! -f "$work/out/.env.images.example" ]] || fail_test "tampered file was kept"

printf 'unlisted\n' > "$work/host/unlisted.txt"
output="$(run_download unlisted.txt || true)"
[[ "$output" == *"does not list unlisted.txt"* ]] || fail_test "unlisted file accepted"

echo ok
