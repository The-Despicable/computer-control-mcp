# computer-control MCP

Windows-first computer-control MCP server: observe/act/wait with safety bindings.
Muse (OMP) stays the development orchestrator; the worker model stays the reasoning
worker; this MCP is the computer capability layer only.

## Architecture

```text
OMP/Muse (workspace ownership, loop/retry/recovery, independent verification)
  -> reasoning worker (GLM / DeepSeek / ChatGPT / etc., focused context only)
  -> Computer Control MCP (observation, perception, mouse, keyboard, window control, sync, safety)
    -> Windows desktop (screen, mouse, keyboard)
```

The MCP contains no provider logic, no dev-loop logic, no project-ownership tools.

## Tool registry (14)

`observe`, `window_list`, `window_focus`, `find_text`, `find_element`,
`click`, `type`, `key_press`, `scroll`, `drag`, `read_text`, `wait`,
`wait_for_text`, `wait_for_change`. Schemas self-describe via `tools/list`.
Perception ladder: `find_text`/`find_element` first, `observe` when visual
reasoning is genuinely required, workspace/files/tests/git for project truth.

## Observation model & screen_id

Every perception/focus tool returns a fresh `screen_id`. Mutations require one, must
arrive within `COMPUTER_CONTROL_MAX_OBSERVATION_AGE_MS`, and are re-gated in-process
immediately before injection (foreground HWND + virtual-screen geometry +
monitor-layout hash). `click`/`scroll`/`drag` accept `space: image|desktop|monitor`.
`window_focus` resolves the target, checks the allowlist BEFORE focusing, focuses,
verifies, then mints a fresh `screen_id`.

### FullUiState vs MutationGateState

`Get-UiState` (FullUiState) is what a binding needs: monitors, virtual screen,
foreground (with process metadata), cursor, timestamp. The pre-injection gate
uses `Get-MutationGateState` — foreground HWND + virtual screen + monitor hash
only. It is deliberately minimal, is never used to mint a binding, and does not
replace the injection-time PowerShell revalidation, which remains authoritative.
`window_focus` uses a single-hwnd lookup (`window_info.ps1`), not a full
enumeration.

### Window geometry convention

Window bounds everywhere (enumeration, foreground, window-target capture) are
**DWM extended-frame bounds** (`DWMWA_EXTENDED_FRAME_BOUNDS`), falling back to
`GetWindowRect` only when DWM is unavailable. One convention, no ad-hoc offsets.

## Mutation receipts & outcome states

Every mutation (`click`, `type`, `key_press`, `scroll`, `drag`, `window_focus`)
returns a receipt and an explicit outcome:

- **CONFIRMED** — dispatched and the backend reported success.
- **REJECTED** — known NOT executed: validation/policy failed before dispatch
  (`NO_OBSERVATION`, `STALE_SCREEN`, `POLICY_DENIED`, `INVALID_COORDINATE`,
  `UNKNOWN_KEY`, `WINDOW_NOT_FOUND`, `INVALID_ARGUMENT`).
- **UNCERTAIN** — dispatch may have happened but the outcome could not be
  established (transport timeout after dispatch, worker death after the request
  was written, truncated communication).

Errors carry `status`, `mutation_id`, `operation` and `reason`. The MCP reports
evidence only: it never retries or compensates. Interpreting `UNCERTAIN` belongs
to the worker/session layer.

## Perception / OCR

`find_text` uses UI Automation first, then OCR. The OCR path is tiled in
TypeScript (`src/core/ocr.ts`): a region larger than `OcrEngine.MaxImageDimension`
is split into a **2-dimensional grid**, every tile is recognized, and tile-local
boxes are offset back to global coordinates. `truncated` is `true` only when
something was actually omitted/capped (a failed tile or the match cap); fully
tiling an oversized region does **not** set it. Regex filtering is compiled with
an explicit .NET match timeout (see below).

## Long content (`read_text`)

`read_text` reads the foreground window's structured text via UI Automation
(TextPattern first, ValuePattern fallback) with **no screenshot, no scrolling and
no OCR**. Output is a bounded page (`offset`, `limit` default 4000, maximum fetch
200000 chars); `truncated`/`total_known` are truthful. An optional `screen_id`
pins the read to an observation's foreground window. Target identity is
**HWND + owner PID**, verified before the read and re-checked after it: an
`expected_hwnd`/`expected_pid` mismatch returns `FOREGROUND_CHANGED`, and an HWND
that was destroyed or reused by another process during the read returns
`STALE_SCREEN` with the text discarded (never another window's content reported
as the bound target). The MCP returns content only; the worker decides what it
means and how to page. This replaces observe→scroll→observe for reading terminal
or document text.

## Bounded regex
Model-supplied regex is validated in TypeScript (length cap + syntax) before any
evaluation, and the PowerShell matcher compiles patterns with a hard .NET
`TimeSpan` match timeout. A pathological pattern cannot stall perception.

## Typing transports

Single-line Windows Terminal, OpenConsole and conhost requests use direct
Unicode by default. For an unrecognized host, select `transport: "unicode"`
explicitly. Clipboard mode uses Ctrl+V and best-effort restoration. It remains
the default for other apps and for tabs or line breaks. Unicode mode rejects
tabs and newlines to avoid sending terminal control keys. Never paste multiline
commands into a live shell unless you intend them to run.

A confirmed dispatch does not verify the application accepted the text.
Test in a blank OpenCode composer using a fresh observation, without Enter:

```json
{"screen_id":"<fresh ID>","text":"MCP test 123","transport":"unicode","preview":{"target":{"monitor":0}}}
```

Check the actual field before submitting. If UNCERTAIN, inspect the composer
and do not replay automatically. Persistent worker timeouts include the last
reported stage when available. Stage frames contain no typed text.

From WSL run `node scripts/check-wsl.mjs --geometry` after building. Keep
display settings fixed. The check compares virtual desktop and monitor
rectangles across control and capture calls with input disabled. Compare
virtual_screen, not the resized JPEG dimensions. All desktop helpers require
per-monitor V2 awareness. A mismatch still blocks input.

## PowerShell execution

By default the backend runs a **persistent PowerShell worker pool**
(`worker.ps1`; request/response frames correlated by id), so `Add-Type` and
startup cost are paid once. `COMPUTER_CONTROL_PS_MODE=auto` (default) falls back
to the spawn-per-call path if the worker cannot start; `worker` forces the pool;
`spawn` forces per-call. Workers are health-checked, restarted on crash, and
closed on shutdown.

### Lanes (concurrency)

Two lanes isolate resource contention:

- **control** (`windows.ps1`, `window_info.ps1`, `focus.ps1`, `state.ps1`,
  `input.ps1`) — cheap window discovery/switching and mutations.
- **perception** (`capture.ps1`, `perception.ps1`, `ocr.ps1`) — capture/UIA/OCR.

A slow UIA traversal or OCR can therefore never starve a window switch or a
mutation. Mutations remain serialized by the mutation lock; lanes only isolate
resources. Sizes: `COMPUTER_CONTROL_PS_CONTROL_POOL` (default 1),
`COMPUTER_CONTROL_PS_PERCEPTION_POOL` (default 2; legacy `COMPUTER_CONTROL_PS_POOL`).

### Fast paths

- Process names come from Win32 `QueryFullProcessImageName` (never the
  `Get-Process` cmdlet, never the host PID).
- `window_focus` resolves exactly **one** hwnd (`window_info.ps1`) instead of
  enumerating every window and every process.
- Shared helpers are loaded once per session (`_bootstrap.ps1`); the persistent
  worker no longer re-parses them per request.
- `COMPUTER_CONTROL_SETTLE_MS` (default 60) tunes the post-injection settle
  before the post-state binding is read (fail-safe).

## Performance instrumentation

Set `COMPUTER_CONTROL_TIMING=1` (or `COMPUTER_CONTROL_LOG=debug`) to emit
structured `[computer-control][timing]` lines on stderr: per-tool `total_ms`,
per-script `queue_wait_ms`/`run_ms`/`lane`, and in-worker stage timings
(`state_ms`, `uia_ms`, `capture_ms`, `encode_ms`, `thumb_ms`, `gate_ms`,
`inject_ms`, `post_ms`, `focus_ms`, `win32_ms`, `enum_ms`, `worker_exec_ms`).
Instrumentation is off by default.


## Startup capability probe

At startup the server probes platform, PowerShell availability and version,
helper presence and OCR availability, and logs a truthful report. On Linux/WSL
it reports `backend_ready: false` and tools keep returning structured
`BACKEND_ERROR` (it does not crash). Set `COMPUTER_CONTROL_REQUIRE_WINDOWS=true`
to fail startup on Windows when the backend is not ready.

## Safety

`NO_OBSERVATION`, `STALE_SCREEN`, `FOREGROUND_CHANGED`, `INVALID_COORDINATE`,
`UNKNOWN_KEY`, `POLICY_DENIED`, `TIMEOUT`, `ACTION_FAILED`, `WINDOW_NOT_FOUND`,
`INVALID_ARGUMENT`, `BACKEND_ERROR`, `INTERNAL_ERROR`. Never clamps coordinates,
redirects stale input, reinterprets timeouts, remaps unknown keys, or injects after
failed foreground validation. `drag` validates both endpoints and re-checks the
foreground/monitor layout immediately before injection.

## Windows requirements

Windows 10 1809+/11, interactive desktop session, Windows PowerShell 5.1
(`pwsh` unsupported: WinRT OCR unavailable), Node >= 18.19. Owner PID via
`GetWindowThreadProcessId`, never `$PID`. OCR needs an installed language pack
(`ocr_available` reported per call). Elevated targets need an equally elevated server.

## MCP client config

```json
{
  "mcpServers": {
    "computer-control": {
      "command": "node",
      "args": ["C:\\path\\to\\keyboard\\dist\\src\\index.js"],
      "env": { "COMPUTER_CONTROL_INPUT_ENABLED": "true", "COMPUTER_CONTROL_ALLOWED_PIDS": "12345" }
    }
  }
}
```

Works from Windows paths, UNC paths, and WSL-hosted paths via Windows Node.

## Known limitations

No window-metadata cache (single-hwnd lookup instead, to avoid cache-invalidation
complexity); no drag path scripting (basic validated primitive only); ValuePattern
matches report whole-control bounds; OS foreground lock can deny focus (verified,
fails loudly); change detection is 8x8-thumbprint based (structural + brightness);
single stdio client; OCR/UIA cost is dominated by the target app's accessibility
tree, not the MCP.

## Test commands

`npm run build` · `npm test` (unit suite) · `npm run gate:b` · `npm run gate:c` ·
`npm run gate:d` · `npm run gate:e`. Report NOT RUN with reason for anything the
environment cannot execute.

## 1.1 desktop feedback

After confirmed input, use the returned `screen_id` for the next action.
The original binding is available as `input_screen_id`. By default the new
binding has no image and supports desktop or monitor coordinates.

For a visual check in the same MCP call, add `preview` to click, scroll,
drag, type or key_press. Example click arguments for an existing image binding:

```json
{
  "screen_id": "<latest image ID>",
  "space": "image",
  "x": 320,
  "y": 240,
  "preview": { "target": { "monitor": 0 }, "max_dimension": 1280, "quality": 70 }
}
```

Choose a target explicitly using the same forms as observe. A small desktop
rectangle limits transfer and exposure. Window captures show visible pixels,
including any overlapping windows. The preview adds capture time inside the
mutation lock but saves a client round trip. A successful preview supplies
the new image binding and metadata under `preview`. If capture fails after
confirmation, call observe separately. Never replay input due to a failed
preview. An immediate frame can precede animation or loading completion.

JPEG previews default to 1280 pixels on the long edge and quality 70.
JPEG captures at quality 70 or below use bilinear resizing. Prefer PNG
for fine text. For short visual waits, wait_for_change accepts poll_ms
down to 50 (default 500). Faster polling costs additional desktop captures.

### Measuring capture latency on Windows

Run `npm ci`, `npm test`, then `node tests/scripts/bench-screen.mjs`
on an interactive Windows desktop with static, non-sensitive content.
The read-only benchmark interleaves three profiles, excludes one warm-up
per profile and prints median and p95 MCP capture times and mean encoded
image bytes. It does not measure application response or model latency.

## OpenCode in WSL controlling the Windows desktop

Keep OpenCode, Git and the build in WSL. The launcher starts Windows
Node.js over WSL interop with a translated entry path. Windows PowerShell
workers stay in the interactive Windows session. Communication uses local
stdio with no listener. This targets the Windows desktop, including visible
WSLg windows. Running npm start under Linux Node alone cannot drive Windows.

Install Node.js on both sides (18.19 or later, preferably a supported LTS).
From the repository in WSL, run:

```bash
npm ci
npm test
node scripts/check-wsl.mjs
```

The check requests one JPEG of monitor 0 with input disabled and prints
metadata only. Keep the desktop unlocked. If Windows Node is installed in
a custom location, set COMPUTER_CONTROL_WINDOWS_NODE to the absolute WSL
path ending in /node.exe for both the check and OpenCode. If Windows blocks
UNC paths, build the checkout under /mnt/c/Users/<user>/ instead.

For the OpenCode v2 CLI, save the absolute launcher path, then register
the server in the trusted project where you want desktop access:

```bash
launcher="$PWD/scripts/wsl.sh"
cd /path/to/trusted/project
opencode mcp add computer-control --env COMPUTER_CONTROL_INPUT_ENABLED=true -- bash "$launcher"
opencode mcp list
```

Omit the --env pair to start observe-only. To limit input, add another
--env COMPUTER_CONTROL_ALLOWED_PIDS=12345 before the double dash, replacing
12345 with the Windows target PID. Input acts on the real desktop. Screenshots
can contain private data and may be passed to the configured model.
Use a blank Notepad document for the first action. Ask OpenCode to observe,
type a short test string and request a preview of monitor 0. Verify the
text visually. Use an image-capable model for screenshot reasoning.

### Reconnecting after an in-place update

Stop the OpenCode process that owns the MCP connection before rebuilding.
Starting another chat can leave the same server and its compiled PowerShell
workers running. Restart the owning host after the build. A successful
check-wsl run tests a separate, fresh server. In the live OpenCode session,
check that type exposes transport and window_list and observe both work
before sending any input. If the schema is still old, check the project's
MCP configuration for an override pointing to a different checkout.
