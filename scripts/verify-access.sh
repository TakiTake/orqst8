#!/usr/bin/env bash
set +x
set -eu
# The terminal never echoes the sealed response or the secret. No argv/env secrets.
[[ -t 0 && -t 1 && -t 2 ]] || { echo 'STOP TTY_PRIVATE' >&2; exit 1; }
if [[ -n ${NODE_DEBUG:-} || -n ${NODE_DEBUG_NATIVE:-} || -n ${SSLKEYLOGFILE:-} ]]; then
  echo 'STOP TTY_DIAGNOSTICS' >&2
  exit 1
fi
exec node scripts/verify-access-cli.mjs "$@"
