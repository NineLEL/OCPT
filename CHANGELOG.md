# Changelog

All notable changes to **OCPT (OpenCode Persistent Thinking)** are documented here.
Each release includes a plain-English overview, detailed feature and behavior notes, and upgrade guidance.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

---

## [0.5.0] - 2026-12-16

### Highlights

OCPT **0.5.0** brings together two major leaps: the **OCPT 2.0 persistent cognitive architecture** (ThinkCycle working memory, workspace-level Project Brain, Context Engine, and multi-role specialist delegation) and a **redesigned, interactive OpenCode V2 TUI experience** with tabbed sidebars, a full Mission Control panel, status-bar indicators, attention banners, styled dialogs, and native Command Palette integration.

Everything continues to run locally inside your existing OpenCode session using your selected model, tools, and permissions — with zero external model calls, no extra API keys, and zero polling.

### What's New

#### Interactive TUI & Mission Control
- **Redesigned Sidebar Card (`sidebar.content`):** Styled with a status-colored left accent border, raised OpenCode theme surface, tinted status badges, visual step/check progress meters, and live AgentScope cache sparklines (`▁▂▃▄▅▆▇█`).
- **Inline Sidebar Views (`Now`, `Plan`, `Brain`, `Tools`):** Switch tabs directly inside the sidebar to inspect upcoming milestones, verification criteria, cognitive hypotheses, active specialists, and one-click actions (`[Pause]`, `[Resume]`, `[Verify]`) without typing commands.
- **Sidebar Quick Footer (`sidebar.footer`):** Persistent bottom bar in the sidebar offering one-click Mission Control toggle, Pause/Resume controls, and quick access to Project Brain even when no task is active.
- **Mission Control Panel (`session.panel`):** Full split or fullscreen interactive dashboard (`Panel↗` or Command Palette) with five scrollable views:
  - **Plan:** Full objective summary, milestone checklist with risk tags, verification criteria with evidence notes, blockers/decisions/discoveries, mode switcher (`deep` / `balanced` / `maximum`), and quick controls.
  - **Brain:** Cognitive phase stepper, thinking mode selector (`auto` / `on` / `off`), hypotheses with visual confidence bars, open questions/risks, and workspace Project Brain memory browser.
  - **Specialists:** Live list of all six specialists (`ArchGuard`, `ReviewPilot`, `TestMind`, `DevFlow`, `SupplyGuard`, `AgentScope`) with one-click enable/disable, auto-routing toggle, and delegated worker status.
  - **Telemetry:** AgentScope rolling cache sparkline, uncached/cached/output token breakdown, cost & budget tracking, session tool health, and slowest-tool latency bar chart.
  - **History:** Recent workspace objectives with progress counters and one-click `[Resume]` for paused or interrupted tasks.
- **Prompt Footer Pill (`prompt.footer.status`):** Compact live status pill next to OpenCode's prompt footer (`● OCPT 1/3 · In progress`) that stays visible when the sidebar is hidden and toggles Mission Control on click.
- **Composer Attention Banner (`session.composer.top`):** Surfaces a focused callout bar right above the prompt only when action is needed (paused/waiting/interrupted, blocked/failed, changed linked spec, or low cache reuse), with one-click `[Resume]` and `[Inspect]`.
- **Command Palette & Styled Dialogs:** Registers six native OpenCode Command Palette actions (`OCPT: Toggle Mission Control Panel`, `Quick Actions…`, `Start New Objective…`, `Pause or Resume Objective`, `Switch Execution Mode…`, `Manage Specialists…`) plus scrollable, syntax-highlighted notice dialogs.

#### OCPT 2.0 Persistent Cognitive Architecture
- **Cognitive Core (`src/cognitive.ts`):** Deterministic, zero-model-call complexity classifier (`trivial`, `simple`, `moderate`, `complex`, `critical`) and persistent working memory (`CognitiveState`) tracking phase, assumptions, hypotheses with confidence scores, structured decisions, open questions, risks, and self-critiques. Controlled via `/ocpt think [auto|on|off]`.
- **Workspace Project Brain (`src/brain.ts`):** Durable cross-session workspace knowledge store (`~/.ocpt/<sha256>/project-memory.json`) with file locking, atomic writes, `.bak` backup, SHA-256 checksum verification, bounded local retrieval, and filesystem-based staleness detection. Managed via `/ocpt memory [search|show|forget|prune]`.
- **Context Engine (`src/context.ts`):** Builds bounded `ContextPacket` payloads delivered inside `ocpt action=status` while preserving prompt-cache reuse when memory and conflict state have not changed.
- **Delegation Engine (`src/delegation.ts`):** Coordinates seven specialist roles (`Explorer`, `Architect`, `Implementer`, `Reviewer`, `Tester`, `Optimizer`, `Security`) through `ocpt action=delegate`, supporting OpenCode native subagent delegation with clean single-agent fallback and conflict detection.
- **Self-Evaluation & Experience Consolidation (`src/diagnostics.ts`):** Evaluates session tool loops, repeated reads/searches, failures, and hypothesis progress, consolidating verified decisions and evidence-backed findings into Project Brain on task completion.

### Improved

- **Shared Reactive TUI Store (`src/tui-state.ts`):** Deduplicates RPC `changed` subscriptions across all five TUI surfaces, guards against stale out-of-order responses on session switches, and persists tab preferences via `ctx.storage` when available.
- **Theme-Native Visuals (`src/tui-theme.tsx`):** Automatically adapts to both dark and light OpenCode themes using resolved surface, border, feedback, and hover tokens with graceful degradation for minimal hosts.
- **Typed RPC Boundaries (`src/rpc.ts`, `src/presentation.ts`, `src/index.ts`):** Keeps `sidebar` and `inspect` strictly read-only (never recovering tasks or exposing constraints/recovery internals) while routing explicit TUI clicks through a validated `action` RPC.

### Upgrade & Install

- **Target Host:** OpenCode **2.5.1** · Node **22.14+**
- **From a Git checkout:**
  ```powershell
  git pull
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  ```
  Then run `/reload` inside OpenCode.
- **From the Release tarball:** Download `ocpt-universal-0.5.0.tgz` from this GitHub Release, verify its `.sha256` checksum, install into your plugin directory with `npm install --ignore-scripts --no-audit --no-fund ./ocpt-universal-0.5.0.tgz`, and point `opencode.jsonc` at `node_modules/ocpt-universal`.
- **State Compatibility:** Backward-compatible with existing v3 `tasks.json` records; cognitive working memory and `project-memory.json` initialize automatically on demand.

---

## [0.3.0] - 2026-12-13

### Highlights

Introduced specification intake from workspace Markdown files, GitHub issues, and session captures, alongside adaptive dependency-aware replanning and AgentScope objective budgets.

### What's New

- **Specification Intake (`/ocpt start @SPEC.md`, `@issue://owner/repo/42`, `/ocpt capture`, `/ocpt spec`, `/ocpt amend`):** Import structured objectives up to 32,000 characters with paged reading and source-change detection.
- **Adaptive Replanning:** Automatically deprioritizes blocked or stalled milestones when alternatives exist and tracks strategy changes in task status and the sidebar.
- **AgentScope Pro (`/ocpt usage`):** Tracks per-objective token counts, rolling 12-step cache reuse, low-cache warnings, uncached-input limits, and USD cost budgets.

### Upgrade & Install

- Compatible with OpenCode 2.5.1 and Node 22.14+. Existing v1/v2 task stores upgrade cleanly to format v3 on the next write.

---

## [0.2.0] - 2026-12-13

### Highlights

Added the live collapsible OpenCode session sidebar and clearer human-readable `/ocpt` command output and error notices.

### What's New

- **Live Session Sidebar (`src/sidebar.tsx`):** Collapsible `sidebar.content` card displaying objective status, step/check progress meters, next focus, active specialists, and session cache reuse via read-only RPC.
- **Cleaner Command Notices:** Structured headings, readable help guide, toast/dialog routing, and sanitized error messages that never echo sensitive or invalid input.

### Upgrade & Install

- Requires OpenCode V2 with TUI slot support (`@opentui/solid` and `solid-js` provided by the host).

---

## [0.1.0] - 2026-12-13

### Highlights

Initial release of **OCPT Universal** for OpenCode V2 — provider-neutral persistent task execution, verification evidence receipts, crash-safe local storage, and six on-demand specialists.

### What's New

- **Persistent Objectives & Verification:** Multi-cycle `deep`, `balanced`, and `maximum` execution modes with proof-receipt verification, manual attestation (`/ocpt attest`), pause/resume/transfer, and optional scheduled wake.
- **Six On-Demand Specialists:** `ArchGuard`, `ReviewPilot`, `TestMind`, `DevFlow`, `SupplyGuard`, and `AgentScope` with intent-based auto-routing and manual toggling.
- **Crash-Safe Persistence:** Directory-locked atomic writes with `.bak` fallback and SHA-256 integrity checks under `~/.ocpt/`.

### Upgrade & Install

- Install with Node 22.14+ and register the built package directory in `opencode.jsonc`.
