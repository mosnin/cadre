#!/usr/bin/env bash
# Uploads release files to Cadre's download bucket (Cloudflare R2 through its S3 API), which a
# Cadre domain serves over HTTPS. Installed apps, the installer and the server updater read from
# there, so none of them depend on the source repository being public.
#
# Usage: publish-downloads.sh <local dir> <bucket prefix> [pointer file]...
#
# Every file in <local dir> that is not a pointer is uploaded first as immutable. Pointer files
# (update feeds, checksum lists, the installer) are uploaded afterwards, in the order given, with
# no-cache, so a client never reads a pointer to a file that is not there yet.
#
# Reads R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY from the environment.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Usage: publish-downloads.sh <local dir> <bucket prefix> [pointer file]..." >&2
  exit 2
fi
source_dir="$1"
prefix="${2%/}"
shift 2
pointers=("$@")

for name in R2_ACCOUNT_ID R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  if [[ -z "${!name:-}" ]]; then
    echo "$name is not set." >&2
    exit 1
  fi
done
if [[ ! "$prefix" =~ ^[a-z0-9][a-z0-9._/-]*$ || "$prefix" == *..* ]]; then
  echo "Refusing bucket prefix '$prefix'." >&2
  exit 1
fi
test -d "$source_dir"
for pointer in "${pointers[@]}"; do
  test -f "$source_dir/$pointer"
done

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
# R2 does not need the newer default request checksums; asking only when required keeps uploads
# compatible across AWS CLI versions.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
endpoint="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

upload() {
  local file="$1" cache="$2"
  aws s3 cp "$source_dir/$file" "s3://${R2_BUCKET}/${prefix}/${file}" \
    --endpoint-url "$endpoint" --cache-control "$cache" --only-show-errors
}

is_pointer() {
  local candidate="$1" pointer
  for pointer in "${pointers[@]}"; do
    [[ "$pointer" == "$candidate" ]] && return 0
  done
  return 1
}

while IFS= read -r -d '' path; do
  file="${path#"$source_dir"/}"
  is_pointer "$file" && continue
  upload "$file" "public, max-age=31536000, immutable"
done < <(find "$source_dir" -maxdepth 1 -type f -print0 | sort -z)

for pointer in "${pointers[@]}"; do
  upload "$pointer" "no-cache"
done
