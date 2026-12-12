#!/usr/bin/env bash
# OpenCode owns stdin/stdout. Send diagnostics only to stderr.
set -euo pipefail
die() { printf 'computer-control: %s\n' "$*" >&2; exit 1; }
command -v wslpath >/dev/null || die 'Run this launcher in WSL with Windows interop enabled.'
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd -- "$root"
entry="$root/dist/src/index.js"
[[ -f "$entry" ]] || die 'Run npm ci and npm run build in the checkout first.'
node_win=${COMPUTER_CONTROL_WINDOWS_NODE:-}
if [[ -z "$node_win" ]]; then
  node_win='/mnt/c/Program Files/nodejs/node.exe'
  [[ -x "$node_win" ]] || node_win=$(command -v node.exe || true)
fi
[[ -x "$node_win" && "$node_win" == */node.exe ]] ||
  die 'Install Windows Node.js or set COMPUTER_CONTROL_WINDOWS_NODE to the WSL path of node.exe.'
# Override inherited Windows settings unless the WSL caller opts into input.
export COMPUTER_CONTROL_INPUT_ENABLED=${COMPUTER_CONTROL_INPUT_ENABLED:-false}
export COMPUTER_CONTROL_REQUIRE_WINDOWS=true
# WSLENV /w forwards values from WSL to Win32. Leave existing entries intact.
for key in INPUT_ENABLED REQUIRE_WINDOWS ALLOWED_PIDS ALLOWED_WINDOW_TITLES MAX_OBSERVATION_AGE_MS OBSERVATION_CACHE MAX_IMAGE_MB PS_MODE PS_CONTROL_POOL PS_PERCEPTION_POOL TIMING LOG; do
  name=COMPUTER_CONTROL_$key
  if [[ -v "$name" ]]; then
    WSLENV="${WSLENV:+$WSLENV:}$name/w"
  fi
done
export WSLENV
win_entry=$(wslpath -w "$entry")
exec "$node_win" "$win_entry"
