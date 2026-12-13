# OCPT Universal 0.2.0

**OpenCode Persistent Thinking** is a server plugin for OpenCode V2 with a small terminal UI companion. It keeps a coding objective, milestones and verification evidence across turns and sessions. Work runs through the current OpenCode session, using its selected model, tools and permission rules. There is no model client, judge, provider configuration or extra API key in OCPT.

## Install on Windows

Target: OpenCode **2.5.1**. Use Node 22.14+ and npm. In PowerShell:

```powershell
git clone https://github.com/NineLEL/OCPT.git
cd OCPT
npm ci --ignore-scripts --no-audit --no-fund
npm run build
(Get-Location).Path.Replace('\', '/')
```

The command above prints the plugin directory. Keep the checkout and its dependencies in place. To make a portable archive instead, run `npm pack` and install the resulting `.tgz` in a dedicated directory with `npm install --ignore-scripts --no-audit --no-fund <path-to-tgz>`. The plugin directory is then `node_modules/ocpt-universal` inside it.

In the **target project's** `opencode.jsonc`, append an entry to the existing `plugins` array. Replace the illustrative directory with the plugin directory from above. Use forward slashes, a directory (not `dist/index.js`), and only one entry. Put it after your existing tool plugins. To opt in globally instead, edit the config under `opencode debug paths config` yourself.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "C:/tools/OCPT", "options": { "mode": "deep", "auto": true } }
  ]
}
```

OpenCode watches the plugin config. In the terminal UI, try `/ocpt`, then `/ocpt capabilities`. Use `/reload` if needed. Short responses are toasts; longer ones use a dialog. These commands do not start a model call. The package has no desktop-specific view. Other clients need to subscribe to the `ocpt` RPC `notice` event for command output. See [compatibility](docs/compatibility.md) for version and test boundaries.

## Session sidebar

Start an objective or enable a specialist to see the OCPT card in OpenCode's session sidebar. Click its header to collapse or expand it. The card updates as work progresses, without polling or model calls.

```text
▾ OCPT             ● In progress
Improve payment retries
Deep · Cycle 0/6 · Work
Steps   ━━━━━┄┄┄┄┄  1/2
Checks  ┄┄┄┄┄┄┄┄┄┄  0/1
Next: Verify retry limits
TestMind
Cache 98.8% · /ocpt status
```

**Steps** counts completed milestones. **Checks** counts criteria backed by evidence. **Cycle** counts automatic continuations in this run. A paused or blocked task shows how to continue. Cache reuse appears only when OpenCode supplies nonzero session input totals. It is the share read from cache, including cache writes in the denominator, not a cost estimate.

Use `/ocpt status` for the full plan, verification criteria, checkpoint and task ID, including when the sidebar is hidden. Use `/ocpt` for the command guide.

## First task

```text
/ocpt start Fix invoice rounding and verify the checkout regression test passes
/ocpt status
```

Plain text becomes both the objective and its single criterion. For separate requirements, pass **one line of JSON**:

```text
/ocpt start {"objective":"Fix invoice rounding","description":"Round at the invoice boundary","constraints":["Keep the public API"],"exclusions":["No deployment"],"criteria":["Checkout regression passes","Type check succeeds"],"priority":"high"}
```

Use short, non-sensitive text. Each fact is limited to 600 characters; the entire structured scope is limited to 4,600 serialized characters. No credentials, raw command output, hidden reasoning or conversation dumps belong here. Local state is plain JSON; credential-pattern filtering is a backstop, not reliable detection of arbitrary secrets.

OCPT starts a normal host turn and offers the agent a single `ocpt` tool. The agent records a plan when useful, checks off steps, and maps observed checks to criteria. If work stops, read `/ocpt status` before resuming. A regular user prompt suspends automatic continuation. Use normal OpenCode interruption to stop a running host operation immediately.

| Command | Effect |
| --- | --- |
| `/ocpt` or `/ocpt help` | Command summary |
| `/ocpt start <text or JSON>` | One open task per session |
| `/ocpt status` | Phase, criteria, step counts, blockers, checkpoint, active specialists |
| `/ocpt cache` | Latest host session input, cache read/write and output counters, when available. No model call. |
| `/ocpt history` | Ten most recently updated workspace tasks, including IDs |
| `/ocpt pause` | Suspend future continuation and cancel an outstanding scheduled wake |
| `/ocpt resume [task-id]` | Resume suspended work. Repeating this while already running in the same session queues no extra turn. Pause the old session before transferring. |
| `/ocpt stop` | Cancel permanently; no rollback of files |
| `/ocpt verify` | Ask the agent to check outstanding criteria on an active task with finished steps |
| `/ocpt attest 0 <observation>` | User-supplied evidence for a zero-based criterion, including a manual check while waiting |
| `/ocpt mode balanced` | Set the current task's mode: `deep`, `balanced`, `maximum` |
| `/ocpt capabilities` | List modules, session overrides and recent activation reasons |
| `/ocpt enable TestMind` / `/ocpt disable TestMind` | Pin or suppress a specialist in this session |
| `/ocpt auto [on\|off]` | Show or set intent routing, separate from task continuation |
| `/ocpt schedule <ISO timestamp>` | Maximum mode only: request a one-shot host automation, e.g. an ISO date with `Z` more than five seconds ahead. Experimental. |

The defaults are six extra turns and two consecutive stalls in deep mode, three and one in balanced, ten and three in maximum. All default to two accumulated tool failures until a successful recognized check. Optional limits in [example.jsonc](example.jsonc) override the defaults. [config.schema.json](config.schema.json) describes the **options** object only.

## Verification and input reuse

OCPT keeps one fixed dispatcher and leaves the system prompt, tool definitions and existing messages untouched during context assembly. The model reads task details and specialist guidance with `ocpt` action `status`. The current source build skips reminders while that result remains visible, even across ordinary automatic continuations. After compaction, resume or a model switch, it requests a fresh handoff when needed. `/ocpt cache` shows host counters, not a per-request hit rate or billing estimate. Provider caching is not guaranteed.

Run tests in the foreground and keep their pass summary visible. Exit code zero alone cannot prove a test ran. Parallel checks can each earn a receipt, but wait for all pending tools before submitting evidence. If an edit overlaps a check or happens during a user interruption, rerun the affected checks after the edit. See [verification details](docs/architecture.md#execution).

## Build and test

```powershell
npm run typecheck
npm test
npm run test:tui
npm run lint
npm run format:check
npm run smoke
npm run bench
npm pack
```

`npm test` builds the package and schema before running Node tests. `npm run test:tui` uses OpenTUI's native test renderer after the build (tested with Node 26.12.1 and its experimental FFI support). `npm run format` formats source, tests, scripts and project configuration. Run the build before `smoke` or `bench`. Smoke needs `tar`, npm and OpenCode on PATH; it installs the packed production dependencies in a temporary directory (registry access may be needed), uses private standalone CLI processes and removes its fixture. `npm pack` rebuilds the distribution. The package has not been published to a registry.

- [Architecture, lifecycle and verification](docs/architecture.md)
- [Specialists and integrations](docs/capabilities.md)
- [Compatibility, tests and measurements](docs/compatibility.md)
- [Troubleshooting and recovery](docs/troubleshooting.md)
