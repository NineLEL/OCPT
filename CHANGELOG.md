# Changelog

All notable changes to **OCPT (OpenCode Persistent Thinking)** are documented here.
Each release includes a plain-English overview, detailed feature and behavior notes, and upgrade guidance.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

---

## [0.7.1] - 2026-12-18

### Highlights

OCPT can now keep an active objective running when the plugin reloads during read-only research or between completed actions.

### Fixed

- Reattach to a busy session without queuing a duplicate turn, resetting progress or discarding verification receipts.
- Preserve existing pauses and permission denials. Wait for explicit resume when the host is idle, permissions are pending or session state cannot be confirmed.
- Keep interrupted writes and checks behind the existing inspection and reconciliation safeguards. Linked Markdown objectives still require a source check on resume.

### Upgrade & Install

Update the plugin to 0.7.1 and run `/reload` in OpenCode. For a local checkout, run `npm ci --ignore-scripts` and `npm run build` first. Use `/ocpt resume` for objectives already waiting before the upgrade.

---

## [0.7.0] - 2026-12-16

### Highlights

OCPT **0.7.0** completes the end-to-end human and agent workflows around Project Brain, specialist delegation, and verification while introducing portable team knowledge, deterministic Markdown handoff reports, workflow templates, workspace-configurable verification and guardrail profiles, terminal task archival, deeper local specialist analyzers, and a modularized Mission Control v2 TUI. Everything remains 100% local, provider-neutral, prompt-cache safe, and free of hidden LLM calls.

### What's New

#### Portable Project Brain & Complete Human/Agent Resolution Flows
- **Manual Memory Authoring, Verification & Dispute Resolution (`src/brain.ts`, `src/commands.ts`, `src/runtime.ts`):** Added `/ocpt memory add <category> <title> :: <content>` (or JSON) to seed authoritative workspace rules directly, `/ocpt memory verify <id>` (and `ocpt action=memory op="verify"`) to re-fingerprint linked files and restore stale memories, `/ocpt memory resolve <keepId> <dropId> [reason]` (and `ocpt action=memory op="resolve"`) to resolve contradictions cleanly, and `/ocpt memory prune --apply` to remove safe stale/rejected/duplicate candidates while preserving disputed entries for explicit review.
- **Project Brain Export & Import (`src/export.ts`, `src/commands.ts`):** Added `/ocpt memory export [md|json] [@file]` and `/ocpt memory import @file.json` with workspace-relative path validation, OpenCode read/write permission checks, secret filtering, deduplication, and automatic local file re-fingerprinting so teams can share verified workspace knowledge cleanly.
- **Human Specialist Conflict Resolution (`src/commands.ts`):** Added `/ocpt resolve <idA> <idB> <resolution>` (and bare `/ocpt resolve` to list open conflicts) so users can directly reconcile blocking specialist disagreements without waiting for another model turn.

#### Deterministic Handoff Reports & Workflow Templates
- **Task Handoff / PR Summary Reports (`src/export.ts`, `src/commands.ts`):** Added `/ocpt export [task-id] [@file.md]` to render a structured, secret-sanitized Markdown report covering objective scope, constraints, milestones, verification receipts, structured decisions, rejected approaches, specialist synthesis, and AgentScope telemetry.
- **Workflow Task Templates (`src/templates.ts`, `src/intake.ts`, `src/dialogs.tsx`):** Added `/ocpt start --template <bugfix|feature|refactor|audit|migration> <objective>` (plus an interactive template picker in `OCPT: Start New Objective…`) to pre-seed tailored milestones, constraints, criteria, and safe specialist recommendations.

#### Configurable Profiles & Task Store Archival
- **Workspace Verification & Guardrail Profiles (`src/config.ts`, `config.schema.json`, `example.jsonc`, `src/observe.ts`, `src/state.ts`):** Added optional `verification.extraChecks`, `verification.sharedConfigPatterns`, `guardrails.allowHighImpact`, and `guardrails.extraHighImpact` options using safe literal/prefix matching so teams can customize recognized check runners, global invalidation triggers, and high-impact command rules in `opencode.jsonc`.
- **Atomic Terminal Task Archival (`src/store.ts`, `src/commands.ts`):** Added `Store.archiveTerminal(keepRecent)` and `/ocpt history archive [keepN]` (plus automatic archival when closed tasks exceed 60 on `/ocpt start`) to move older terminal tasks into `tasks.archive.json`, keeping per-tool atomic writes fast as workspace history grows.

#### Mission Control v2, Read-Only Search/Inspect RPCs & Deeper Specialists
- **Server-Backed Brain Search & Past-Task Inspection (`src/rpc.ts`, `src/index.ts`, `src/tui-state.ts`):** Added read-only `brainSearch` (searches all 256 memories server-side by query, category, and status) and `inspectTask` (reads active and archived tasks to inspect Markdown reports without resuming).
- **Interactive Mission Control v2 (`src/panel.tsx`, `src/tui/tabs/*`, `src/dialogs.tsx`, `src/tui.ts`):** Modularized the 1,310-line panel into focused tab modules and added `[Export]` in Overview, inline `[Attest…]` on unverified/stale criteria and `[Spec Check]`/`[Amend…]` in Plan, `[+ Add]`, compact `[Status:all]` filter cycling, `[Clean]` confirmed prune, `[Keep This (Resolve)]` and `[Verify Fresh]` in Brain detail popups, inline `[Resolve…]` on specialist conflicts, `[Report]` and `[Archive Old]` in History, and `?` keyboard shortcut help.
- **Deeper Local Specialist Analyzers (`src/capabilities/review.ts`, `src/capabilities/arch.ts`, `src/capabilities/tests.ts`):** Expanded `ReviewPilot` from 4 to 11 diff heuristics (dynamic `eval`/`Function`, interpolated shell/SQL, credential literals, `debugger`, `.only` markers, `@ts-ignore`/`as any`, plus `summary.sourceWithoutTests`), added `fanIn`/`fanOut`/`instability` hub scoring and transitive `impacted` module sets to `ArchGuard`, and upgraded `TestMind` to normalized path-prefix and file-stem coverage matching.

### Improved

- **Actionable Sanitized Tool Errors (`src/runtime.ts`, `src/index.ts`):** Introduced `SafeDispatchError` and a static safe-message allowlist so models receive exact recovery reasons (such as duplicate milestone labels, missing specialist activation, or changed source files) without leaking raw input or secrets.
- **Single-Read Brain Snapshots (`src/brain.ts`, `src/presentation.ts`):** Replaced three separate `project-memory.json` disk reads per Mission Control inspection with a single `brain.inspectSnapshot()` load sorted newest-first.
- **Broader Foreground Verification & Path Parsing (`src/observe.ts`):** Added recognition for `cargo clippy/check/build`, `go vet/build`, `dotnet build`, `uv run pytest`, `python3 -m pytest`, `pnpm exec`, `bunx`, `eslint`, `oxlint`, `playwright`, `mocha`, `ava`, `mypy`, `pyright`, `flake8`, and `make`/`just` checks, plus Windows backslash path normalization, `--package`/`-p`/`-k` scope targets, and wider mutated-path keys (`file_paths`, `old_path`, `new_path`, `destination`).

### Fixed

- **Consolidation on Manual Attestation Completion (`src/commands.ts`):** Fixed a gap where finishing a task via `/ocpt attest` did not run `consolidateExperience()`, ensuring manually attested objectives now persist their verified decisions and lessons into Project Brain.
- **Context & Memory Refresh Sensitivity (`src/runtime.ts`):** Expanded `memKey` and `contextFingerprint` so Project Brain retrieval and `status` handoffs refresh accurately when phases, open questions, milestones, stale checks, or tool loops change, while maintaining zero extra tokens on unchanged steps.
- **Repository Hygiene:** Removed four legacy `.tgz` build archives from the repository root (`*.tgz` remains gitignored).

### Upgrade & Install

- **Target Host:** OpenCode **2.5.1** · Node **22.14+**
- **From a Git checkout:**
  ```powershell
  git pull
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  ```
  Then run `/reload` inside OpenCode.
- **From the Release tarball:** Download `ocpt-universal-0.7.0.tgz` from this GitHub Release, verify its `.sha256` checksum, install with `npm install --ignore-scripts --no-audit --no-fund ./ocpt-universal-0.7.0.tgz`, and point `opencode.jsonc` at `node_modules/ocpt-universal`.
- **State Compatibility:** 100% backward-compatible with existing v1/v2/v3 `tasks.json` and v1 `project-memory.json` files. All new plugin options and archival features are additive with safe defaults.

---

## [0.6.0] - 2026-12-16

### Highlights

OCPT **0.6.0** deepens persistent cognition, verification precision, specialist synthesis, and Mission Control usability across every layer of the plugin. Project Brain now tracks evidence provenance, detects contradictions without silently merging opposing claims, fingerprints file evidence with SHA-256 content hashes, and consolidates completed tasks idempotently without cross-contaminating unrelated proof receipts. Verification gains impact-aware invalidation so edits to unrelated files do not wipe out independently proven checks, while Mission Control adds an **Overview** tab, interactive detail popups, keyboard tab shortcuts (`1`–`6`), Project Brain search/filtering with confirmed deletion, and a structured session **Event Timeline**.

### What's New

#### Intelligent Project Brain & Idempotent Consolidation
- **Evidence Provenance & Contradiction Preservation (`src/brain.ts`):** Memory entries now record provenance (`user`, `file`, `symbol`, `test`, `tool`, `specialist`, `inference`), linked `files`/`symbols`, `outcome` (`fact`, `rejected`, `lesson`), `sourceTaskId`, `consolidationKey`, and `contradictsIds`. Inference- or specialist-only observations can no longer self-promote to `verified`, weaker provisional observations never overwrite verified content, and opposing claims are preserved side-by-side as `disputed` until explicitly resolved via `resolveDispute`.
- **Content-Hash Freshness (`src/brain.ts`):** Fresh file evidence captures a bounded SHA-256 `contentHash` when available. `checkStaleness` compares actual file bytes first (ignoring harmless timestamp touches) and falls back conservatively to modification timestamps for legacy entries, while missing files always invalidate dependent claims with an explicit `staleReason`.
- **Claim-Matched, Idempotent Experience Consolidation (`src/diagnostics.ts`):** Completing a task now matches test receipts strictly to the specific decision or criterion they support instead of copying every receipt onto every decision. Rejected hypotheses remain explicitly flagged (`outcome: "rejected"`) so future tasks avoid repeating failed paths. Stable `consolidationKey` anchors make repeated consolidation safe across restarts and retries.
- **Context-Aware Retrieval (`src/brain.ts`, `src/runtime.ts`):** Project Brain retrieval scores objective, description, constraints, active hypotheses, open questions, discoveries, prior failures, files, symbols, category weight, verification status, confidence, and freshness—excluding unrelated memories while surfacing stale or disputed warnings clearly.

#### Cognitive Continuity, Adaptive Planning & Impact-Aware Verification
- **Hardened Cognitive State & Next-Action Engine (`src/cognitive.ts`, `src/state.ts`):** Hypotheses track `contradictingEvidence`, `rejectionReason`, `nextAction`, and `"challenged"` status, and can never be marked `confirmed` without direct supporting evidence. Structured decisions track `status` (`active`, `superseded`, `needs_review`), `evidence`, `criteria`, and `supersedes` history while staying synchronized with task-level `decisions`. `deriveNextAction` replaces generic placeholders with concrete next steps grounded in blockers, conflicts, active hypotheses, open questions, milestones, or stale checks.
- **Critical-Path Adaptive Planning (`src/state.ts`):** `ready(task)` prioritizes milestones that unblock downstream work and higher-risk steps first, rejects duplicate milestone labels, bounds endless replan loops (`max 6`), and records `planHistory` for Mission Control.
- **Impact-Aware Verification Invalidation (`src/observe.ts`, `src/state.ts`):** Targeted checks record their `scope` and tool hooks extract mutated file paths. Edits to provably independent files preserve unrelated scoped evidence, while edits to affected files mark only impacted criteria `stale` (with `staleReason`), and edits to shared manifests/configs or unknown shell commands conservatively invalidate all evidence.
- **Evidence-Based Specialist Conflict Detection & Resolution (`src/delegation.ts`, `src/runtime.ts`):** Specialists report `confidence` and computed `evidenceQuality` (`strong` / `moderate` / `weak`). High-severity unresolved conflicts block task completion until reconciled via `ocpt action=delegate op="resolve"`.
- **Structured Self-Correction Diagnostics (`src/diagnostics.ts`):** Every diagnostic now includes `what`, `why`, `evidence`, and `recommendation`, expanding coverage to stalled milestones, repeated replanning, contradictory active decisions, stale/disputed memories, and missing criteria.

#### Mission Control 6-Tab Refinement & Interactive Detail Popups
- **6 Tabs + Keyboard Navigation (`src/panel.tsx`, `src/tui.ts`):** Added the dedicated **Overview** tab alongside **Plan**, **Brain**, **Specialists**, **Telemetry**, and **History**, with `1`–`6` keyboard shortcuts scoped strictly to when Mission Control is open.
- **Interactive Detail Popups (`src/dialogs.tsx`):** Click any milestone, Project Brain memory, hypothesis, structured decision, or delegated specialist finding to inspect full evidence, provenance, dependencies, risks, and contradictions in a scrollable modal.
- **Full Project Brain Explorer & Safe Confirmations (`src/panel.tsx`, `src/dialogs.tsx`):** Filter workspace memories by category or keyword search, run prune checks, and require explicit `ctx.ui.dialog.confirm` confirmation before forgetting a memory or stopping an active objective.
- **Session Event Timeline & Honest Telemetry (`src/panel.tsx`, `src/presentation.ts`):** History now shows a timestamped timeline of task, cognitive, plan, delegation, and verification events. Telemetry explicitly separates unavailable provider pricing from `$0.00`.

### Improved

- **Cross-Model Evaluation & Migration Coverage (`test/eval.test.mjs`, `test/migration.test.mjs`, `test/sidebar.render.mjs`):** Added deterministic scenario tests covering all 8 evaluation workflows (persistent knowledge precision, rejected hypotheses, interruption recovery, impact-aware invalidation, specialist disagreement/resolution, adaptive planning, idempotent consolidation/contradictions/content-hash staleness, and interactive UI popups/confirmations/narrow widths) plus forward migration tests for legacy task and memory files.
- **Read-Only UI Guarantee (`src/presentation.ts`, `src/brain.ts`):** Mission Control inspection reads memories via non-mutating `brain.list()` so opening or browsing the Brain tab never mutates `accessCount` or task state.

### Upgrade & Install

- **Target Host:** OpenCode **2.5.1** · Node **22.14+**
- **From a Git checkout:**
  ```powershell
  git pull
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  ```
  Then run `/reload` inside OpenCode.
- **From the Release tarball:** Download `ocpt-universal-0.6.0.tgz` from this GitHub Release, verify its `.sha256` checksum, install with `npm install --ignore-scripts --no-audit --no-fund ./ocpt-universal-0.6.0.tgz`, and point `opencode.jsonc` at `node_modules/ocpt-universal`.
- **State Compatibility:** 100% backward-compatible with existing v1/v2/v3 `tasks.json` and v1 `project-memory.json` files. All new fields use safe additive defaults with zero data loss.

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
