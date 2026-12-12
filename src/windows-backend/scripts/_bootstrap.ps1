# Shared-helper loader. In the persistent worker the helpers are loaded once and
# this becomes a cheap flag check on every subsequent request; standalone
# invocations (spawn fallback / -File) load them here. Avoids re-parsing
# _win32.ps1 (with its C# here-string) and _state.ps1 on every call.
if (-not $global:CC_HELPERS_LOADED) {
  . "$PSScriptRoot\_io.ps1"
  . "$PSScriptRoot\_win32.ps1"
  . "$PSScriptRoot\_state.ps1"
  $global:CC_HELPER_VERSION = "1.1.1"
  $global:CC_HELPERS_LOADED = $true
}

# This script is read on every call. Node and the compiled W type can survive
# an in-place rebuild, so reject incompatible workers before reading any request.
if ($global:CC_WORKER -and ($env:CC_MCP_VERSION -ne "1.1.1" -or $global:CC_HELPER_VERSION -ne "1.1.1")) {
  Fail "BACKEND_ERROR" "MCP version mismatch. Fully stop the OpenCode host and reconnect computer-control. Expected 1.1.1. No action sent."
}
