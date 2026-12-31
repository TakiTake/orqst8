#!/usr/bin/env bash
set +x
set -eu
# The terminal never echoes the sealed response or the secret. No argv/env secrets.
[[ -t 0 && -t 1 && -t 2 ]] || { echo 'Use a private interactive terminal.' >&2; exit 1; }
if [[ -n ${NODE_DEBUG:-} || -n ${NODE_DEBUG_NATIVE:-} || -n ${SSLKEYLOGFILE:-} ]]; then
  echo 'Disable diagnostics before verification.' >&2
  exit 1
fi
saved=$(stty -g)
trap 'stty "$saved"' EXIT
stty -echo
node scripts/verify-access.mjs
