# OCPT 2.0 (ocpt-universal)

**OpenCode Persistent Thinking** is a provider-neutral persistent cognitive layer and server plugin for OpenCode V2 with a lightweight terminal UI companion. It keeps coding objectives, adaptive ThinkCycle working memory (hypotheses, structured decisions, self-critique), workspace-level Project Brain knowledge, dynamic specialist delegation, and verification evidence across turns and sessions. Work runs through the current OpenCode session, using its selected model, tools and permission rules. There is no model client, judge, provider configuration or extra API key in OCPT.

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

## Session sidebar & TUI

Start an objective or enable a specialist to see the OCPT card in OpenCode's session sidebar. Click its header to collapse or expand it, switch inline views (`Now`, `Plan`, `Brain`, `Tools`), or click `Panel↗` to open the full **OCPT Mission Control** panel. Every surface updates reactively without polling or model calls.

```text
┃ ▾ OCPT              ● In progress
┃ Improve payment retries
┃ Deep · Cycle 0/6 · Work
┃ Steps   ━━━━━┄┄┄┄┄  1/2
┃ Checks  ┄┄┄┄┄┄┄┄┄┄  0/1
┃ Next: Verify retry limits
┃ ◆ TestMind
┃ Recent 84.2% ▆▇█ · $0.0120
┃ Now Plan Brain Tools       Panel↗
┃ Cache 98.8% · /ocpt status
```

- **Sidebar card (`sidebar.content`) & quick bar (`sidebar.footer`):** Left-accented card styled with your active OpenCode theme, inline tabs for milestones/criteria, cognitive hypotheses, specialist tools, stale-check indicators, and AgentScope cache sparkline (`▁▂▃▄▅▆▇█`), plus one-click Pause/Resume and panel toggle in the sidebar footer.
- **Mission Control panel (`session.panel`):** Full split or fullscreen interactive dashboard with six tabs and `1`–`6` / `?` keyboard shortcuts — **Overview** (objective, phase, progress, concrete next action, `[Export]` handoff report, diagnostics, blockers), **Plan** (clickable milestones with dependency popups, verification criteria with `verified`/`stale`/`pending` badges and inline `[Attest…]`, `[Spec Check]`/`[Amend…]`, plan revision history), **Brain** (server-backed Project Brain explorer with category & status filters, `[+ Add]`, search, provenance/contradiction detail popups with `[Keep This (Resolve)]` and `[Verify Fresh]`, confirmed deletion & safe batch `[Clean]`, plus hypotheses & structured decisions), **Specialists** (one-click enable/disable, auto-routing toggle, delegated worker findings popups, inline `[Resolve…]` conflict dialog), **Telemetry** (AgentScope cache sparkline, token breakdown, honest cost availability, continuations, tool latency chart), and **History** (session event timeline + recent workspace objectives with one-click `[Report]` inspection, `[Archive Old]`, and `[Resume]`).
- **Prompt status pill (`prompt.footer.status`) & attention banner (`session.composer.top`):** Keeps live OCPT progress visible and clickable even when the sidebar is hidden, and surfaces a focused callout above the composer only when an objective pauses, blocks, detects a changed spec, or hits low cache reuse.
- **Command Palette & styled dialogs:** Open OpenCode's command palette for `OCPT: Toggle Mission Control Panel`, `OCPT: Quick Actions…`, `OCPT: Start New Objective…`, `OCPT: Switch Execution Mode…`, `OCPT: Manage Specialists…`, and `OCPT: Pause or Resume Objective`. Long command outputs and item inspections open in formatted scrollable dialogs, and destructive actions (`Stop`, `Forget Memory`) require explicit confirmation.

**Steps** counts completed milestones. **Checks** counts criteria backed by evidence. **Cycle** counts automatic continuations in this run. Cache reuse appears only when OpenCode supplies nonzero session input totals. Use `/ocpt status` for a text summary or `/ocpt` for the command guide.

## First task

```text
/ocpt start Fix invoice rounding and verify the checkout regression test passes
/ocpt status
```

Plain text becomes both the objective and its single criterion. For separate requirements, pass **one line of JSON**:

```text
/ocpt start {"objective":"Fix invoice rounding","description":"Round at the invoice boundary","constraints":["Keep the public API"],"exclusions":["No deployment"],"criteria":["Checkout regression passes","Type check succeeds"],"priority":"high"}
```

Use non-sensitive text. Individual facts (including constraints and criteria) are limited to 600 characters. Longer objectives become a paged specification, up to 32,000 characters, with a compact title. The structured scope including the title and extracted fields is limited to 4,600 serialized characters. Local state includes the accepted spec in plain JSON. Keep credentials, raw command output, hidden reasoning and conversation dumps out of it.

OCPT starts a normal host turn and offers the agent a single `ocpt` tool. The agent records a plan when useful, checks off steps, and maps observed checks to criteria. If work stops, read `/ocpt status` before resuming. A regular user prompt suspends automatic continuation. Use normal OpenCode interruption to stop a running host operation immediately.

| Command | Effect |
| --- | --- |
| `/ocpt` or `/ocpt help` | Command summary |
| `/ocpt start [--template <name>] <text or JSON>` | One open task per session; optional presets: `bugfix`, `feature`, `refactor`, `audit`, `migration` |
| `/ocpt start @docs/SPEC.md` | Import workspace Markdown after OpenCode's read permission check |
| `/ocpt start @issue://owner/repo/42` | Import a public GitHub issue after a web permission check. Short form `@issue://42` needs `githubRepository` in options. |
| `/ocpt capture` | Start from the last user text in the current session context. Does not copy attachments, assistant replies or synthetic messages. |
| `/ocpt spec` · `/ocpt spec 0` | Show the index or a zero-based page |
| `/ocpt spec check` | Compare the linked file or issue with the saved snapshot. A detected change blocks further work until amendment. |
| `/ocpt amend <replacement>` | Replace a paused objective, plan and evidence. Keeps the task ID, checkpoint history and resource usage. Review before resuming. |
| `/ocpt export [task-id] [@file.md]` | Generate a deterministic Markdown handoff / PR summary report (inline or saved to workspace) |
| `/ocpt usage` | Show observed objective tokens, costs, recent cache reuse, repeat activity and tool timing |
| `/ocpt status` | Phase, criteria, step counts, blockers, checkpoint, active specialists |
| `/ocpt cache` | Latest host session input, cache read/write and output counters, when available. No model call. |
| `/ocpt history [archive [keepN]]` | Ten most recently updated workspace tasks, or archive old closed tasks into `tasks.archive.json` |
| `/ocpt pause` | Suspend future continuation and cancel an outstanding scheduled wake |
| `/ocpt resume [task-id]` | Resume suspended work. Repeating this while already running in the same session queues no extra turn. Pause the old session before transferring. |
| `/ocpt stop` | Cancel permanently; no rollback of files |
| `/ocpt verify` | Ask the agent to check outstanding criteria on an active task with finished steps |
| `/ocpt attest 0 <observation>` | User-supplied evidence for a zero-based criterion (consolidates verified lessons into Project Brain on completion) |
| `/ocpt resolve <idA> <idB> <resolution>` | Resolve an active specialist delegation conflict directly |
| `/ocpt mode balanced` | Set the current task's mode: `deep`, `balanced`, `maximum` |
| `/ocpt think [auto\|on\|off]` | Inspect cognitive phase, complexity, hypotheses and next action, or toggle thinking mode for the current task |
| `/ocpt memory [add\|search\|show\|verify\|resolve\|forget\|prune [--apply]\|export\|import]` | Manage, verify, resolve contradictions, prune, export (`md`/`json`), or import Project Brain knowledge |
| `/ocpt capabilities` | List specialists, cognitive engine settings, Project Brain stats, detected context integrations, delegation roles and budgets |
| `/ocpt enable TestMind` / `/ocpt disable TestMind` | Pin or suppress a specialist in this session |
| `/ocpt auto [on\|off]` | Show or set intent routing, separate from task continuation |
| `/ocpt schedule <ISO timestamp>` | Maximum mode only: request a one-shot host automation, e.g. an ISO date with `Z` more than five seconds ahead. Experimental. |

The defaults are six extra turns and two consecutive stalls in deep mode, three and one in balanced, ten and three in maximum. All default to two accumulated tool failures until a successful recognized check. Optional limits in [example.jsonc](example.jsonc) override the defaults. [config.schema.json](config.schema.json) describes the **options** object only.

## OCPT 2.0 Cognitive Architecture

OCPT 2.0 organizes its persistent intelligence into six cooperating on-demand TypeScript subsystems (never a background agent swarm):

- **Cognitive Core & ThinkCycle** (`src/cognitive.ts`): Deterministic, zero-model-call complexity classification (`trivial` to `critical`), adaptive ThinkCycle stages (`understanding → investigating → hypothesizing → deciding → executing → challenging → verifying → consolidating`), bounded hypothesis tracking, structured decisions, and self-critique checklists. Trivial tasks skip unnecessary stages automatically.
- **Project Brain** (`src/brain.ts`): Workspace-isolated long-term knowledge store (`~/.ocpt/<workspaceHash>/project-memory.json`) with 9 categories, evidence references, local bounded lexical/tag/file/symbol retrieval (no external embeddings or vector DB), deduplication, file-mtime staleness detection, and experience consolidation on task completion. Speculative claims without evidence are never promoted to `verified`.
- **Intelligent Context Engine** (`src/context.ts`, `src/integrations.ts`): Builds compact, selective Context Packets combining cognitive state, relevant Project Brain facts, detected integrations (CodeGraph, AFT, Magic Context, Plannotator), and diagnostics, with fingerprinting to avoid repeated unchanged context injection.
- **Dynamic Specialist Delegation** (`src/delegation.ts`): Unified specialist roles (`Explorer`, `Architect`, `Implementer`, `Reviewer`, `Tester`, `Optimizer`, `Security`) mapped to existing OCPT specialists, with explicit write-scope enforcement, concurrency/retry budgets, evidence requirements, conflict detection, interruption reconciliation, and native OpenCode `subagent`/`task` tool delegation (with graceful single-agent fallback when unavailable).
- **Self-Evaluation & Adaptation** (`src/diagnostics.ts`): Detects repeated searches/reads, loops, failures, rejected hypotheses, delegation conflicts, and verification gaps, recommending concrete strategy shifts.

## Intelligent persistence

For a multi-step task, write `SPEC.md` in your workspace and run `/ocpt start @SPEC.md`:

```markdown
# Correct invoice rounding
## Constraints
- Keep the public API unchanged
## Milestones
1. Reproduce the rounding error
2. Fix the calculation
3. Check the regression suite
## Acceptance criteria
- The regression tests pass
- The project type-checks
```

OCPT creates a dependency chain from listed milestones. Without milestones, multiple extracted criteria become independent starting points. Long unstructured objectives get a three-stage draft. The agent can refine unfinished steps without resetting failure limits. A failed check or stalled cycle can move another ready step to the front. The sidebar shows **Adapting**, the next milestone, and strategy changes. Checked Markdown boxes never count as verification.

The saved text is split into pages of at most 1,600 characters. The model receives an outline, then reads relevant pages through the existing `ocpt` tool. A linked file is rechecked on manual resume and before accepting evidence. Use `/ocpt spec check` to check GitHub explicitly; OCPT does not poll. Review imported requirements as untrusted text. Markdown tasks require manual rather than scheduled wake-up.

**AgentScope Pro:** `/ocpt usage` separates objective step usage from session-wide `/ocpt cache`. The sidebar's **Recent** value weights the last 12 observed model steps by input size. Three consecutive requests with at least 1,024 input tokens each below `cacheWarningPercent` trigger a warning (default 50, zero disables). Three identical consecutive reads or searches trigger a separate hint.

Optional `maxUncachedInput` and `maxCostUSD` limits stop additional OCPT admissions once observed usage reaches a limit. They persist across pauses, amendments and transfers. They are **not a hard billing cap**: in-flight work, delayed or unavailable counters, and work outside the objective can still incur costs. See [example options](example.jsonc).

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
npm run release:check
npm run smoke
npm run bench
npm pack
```

## Releases

Every new version publishes an automated GitHub Release via [`.github/workflows/release.yml`](.github/workflows/release.yml) with the built `.tgz` package, SHA-256 checksum, and detailed release notes extracted from [CHANGELOG.md](CHANGELOG.md).

1. Bump `version` in `package.json` and `package-lock.json`.
2. Add a matching `## [X.Y.Z] - YYYY-MM-DD` section to [CHANGELOG.md](CHANGELOG.md) with `### Highlights`, detailed change bullets (`### What's New`, `### Improved`, `### Fixed`, etc.), and `### Upgrade & Install`.
3. Run `npm run release:check` locally to verify the changelog gate passes, then push to `main` (or push tag `vX.Y.Z`). The workflow validates the changelog, runs format/lint/typecheck/tests, packs the tarball, and publishes the GitHub Release.

`npm test` builds the package and schema before running Node tests. `npm run test:tui` uses OpenTUI's native test renderer after the build (tested with Node 26.12.1 and its experimental FFI support). `npm run format` formats source, tests, scripts and project configuration. Run the build before `smoke` or `bench`. Smoke needs `tar`, npm and OpenCode on PATH; it installs the packed production dependencies in a temporary directory (registry access may be needed), uses private standalone CLI processes and removes its fixture. `npm pack` rebuilds the distribution. The package has not been published to a registry.

- [Architecture, lifecycle and verification](docs/architecture.md)
- [Specialists and integrations](docs/capabilities.md)
- [Compatibility, tests and measurements](docs/compatibility.md)
- [Troubleshooting and recovery](docs/troubleshooting.md)
