#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin with spaces"
export PATH="$tmp/bin with spaces:$PATH"
export COMPUTER_CONTROL_WINDOWS_NODE="$tmp/bin with spaces/node.exe"
cat > "$tmp/bin with spaces/wslpath" <<'MOCK'
#!/usr/bin/env bash
[[ "$1" == -w && -f "$2" ]] || exit 2
printf '%s\n' 'C:\Test Folder\index.js'
MOCK
cat > "$COMPUTER_CONTROL_WINDOWS_NODE" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ $# == 1 && "$1" == 'C:\Test Folder\index.js' ]]
[[ "$WSLENV" == KEEP/u:*COMPUTER_CONTROL_INPUT_ENABLED/w* ]]
[[ "$WSLENV" == *COMPUTER_CONTROL_REQUIRE_WINDOWS/w* ]]
[[ "$COMPUTER_CONTROL_REQUIRE_WINDOWS" == true ]]
printf '%s\n' "$COMPUTER_CONTROL_INPUT_ENABLED"
cat
MOCK
chmod +x "$tmp/bin with spaces/"*
cd "$tmp"
export WSLENV=KEEP/u
unset COMPUTER_CONTROL_INPUT_ENABLED
[[ $(bash "$root/scripts/wsl.sh" <<< ping) == $'false\nping' ]]
export COMPUTER_CONTROL_INPUT_ENABLED=true
[[ $(bash "$root/scripts/wsl.sh" <<< ping) == $'true\nping' ]]
echo 'WSL launcher mock passed'
