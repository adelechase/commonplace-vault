#!/usr/bin/env bash
# Production previews must be signed separately from public CI.
set -euo pipefail
umask 077
if [[ $# != 5 ]]; then
  echo "Usage: $0 APKSIGNER INPUT_APK OUTPUT_APK PKCS12_KEYSTORE PASSWORD_FILE" >&2
  exit 2
fi
signer=$1; input=$2; output=$3; keystore=$4; password_file=$5
expected=8165503d6898584fd5ec761708be7eda1fcf7841cfcca0b8775751252b3c2a5a
actual=$(keytool -exportcert -keystore "$keystore" -storepass:file "$password_file" -alias commonplace | sha256sum | awk '{print $1}')
[[ "$actual" == "$expected" ]] || { echo "Signing certificate mismatch; do not distribute." >&2; exit 1; }
[[ "$input" != "$output" && ! -e "$output" ]]
"$signer" sign --ks "$keystore" --ks-key-alias commonplace --ks-pass "file:$password_file" --key-pass "file:$password_file" --out "$output" "$input"
"$signer" verify --verbose --print-certs "$output" | tee /dev/stderr | grep -F "Signer #1 certificate SHA-256 digest: $expected" >/dev/null
