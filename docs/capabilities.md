# Specialists and optional tools

The default is six dormant modules. An anchored request such as “Review staged changes” selects at most one automatic module. A vague question or incidental mention stays in core. Manual `enable` pins the module; `disable` suppresses routing to it. Temporary modules expire at idle after the task stops, on intervention or at the next prompt. Parallel activations share the same import. Session overrides are in memory; use the plugin options `enabled`, `disabled` and `auto` for persistent defaults. `disabled` wins over configured preferences. Activation reasons are displayed by `/ocpt capabilities`.

Routing first checks the direct request. It can also recognize a short project name (one to three capitalized words or a possessive) between the verb and its object. For example, “Inspect OCPT Universal's architecture” selects ArchGuard and “Run my-app's regression tests” selects TestMind. “What is OCPT Universal's architecture?” stays in core. Use explicit activation when a name or phrasing is ambiguous.

## What runs

Each module supplies an analysis function and short instructions. The selected model collects targeted observations with host tools, then sends a JSON string in `data` to the `ocpt` dispatcher. Results cover only the supplied observations. There is no implicit crawl. Example tool input:

```json
{"action":"analyze","capability":"ArchGuard","data":"{\"edges\":[[\"ui\",\"db\"],[\"db\",\"ui\"]]}"}
```

| Request | Local analysis and limits |
| --- | --- |
| Inspect architecture | **ArchGuard** traverses directed edges, reports cycle witnesses, forbidden edges and high fan-out, groups shared responsibility labels and compares proposed vs baseline graphs. Boundaries, roles and edges must be supplied. |
| Review staged changes | **ReviewPilot** reads unified diff additions, derives file/line and ranks selected correctness and complexity patterns. Prior finding IDs can be rechecked. Supply uncommitted, staged, commit or branch diffs via read-only host Git tooling. Moved lines need manual revalidation. A conservative guard rejects suspected edits while active. |
| Improve test coverage | **TestMind** ranks suites by changed paths in observed coverage maps, identifies gaps, flags mixed results and reports the last run. Compare equivalent runs; mixed results alone do not prove flakiness. The agent runs checks through normal tools. |
| Coordinate multiple branches | **DevFlow** parses short Git status, reports unmerged paths, owner overlaps, outstanding dependencies and possible directory-based commit groups. The agent checks branches/worktrees with local tools. It does not create worktrees or dispatch agents itself. |
| Audit dependencies | **SupplyGuard** summarizes local manifest/lockfile observations: direct usage, parent chains, deprecation, age, license, changed resolution and simple numeric version comparisons where supplied. No remote audit, vulnerability discovery, registry lookup, removal or upgrade. |
| Investigate inefficient agent behavior | **AgentScope Pro** (activation name `AgentScope`) reports calls, repeated reads/searches, tool durations, loops, tool errors, phase wall time, cycles and verified criteria. Session metrics reset on reload. `/ocpt usage` shows durable objective input/output, reported cost, rolling cache reuse and configured continuation budgets. `/ocpt cache` shows separate session totals. Missing costs are not estimated. |

For an active task, `ocpt` also accepts `{"action":"status"}`, `{"action":"update","data":"{\"done\":0,\"cognitive\":{...}}"}`, `{"action":"memory","data":"{\"op\":\"search\",\"query\":\"...\"}"}`, and `{"action":"delegate","data":"{\"op\":\"plan\",\"assignment\":{...}}"}`. Task facts, cognitive state, memory records, and delegation payloads are validated independently of analysis inputs. Use small slices; dispatcher input is limited to 160,000 characters and output to 24,000.

## Dynamic specialist roles (OCPT 2.0)

Existing specialist modules are unified with OCPT 2.0's delegation roles so there is no competing specialist architecture:

| Role | Access | Existing module | Purpose |
| --- | --- | --- | --- |
| **Explorer** | Read-only | Core tools / CodeGraph | Code, symbol, dependency and history investigation |
| **Architect** | Read-only | `ArchGuard` | Architecture, constraints, dependency impact and minimal designs |
| **Implementer** | Explicit write scope | `DevFlow` | Scoped implementation without overlapping parallel writes |
| **Reviewer** | Read-only | `ReviewPilot` | Assumption critique, edge cases and regression review |
| **Tester** | Test execution | `TestMind` | Test selection, reproduction, verification and failure analysis |
| **Optimizer** | Read-only | `AgentScope` | Bottlenecks, allocations, complexity and tool efficiency |
| **Security** | Read-only | `SupplyGuard` | Input handling, permission boundaries, auth and dependency risks |

Native delegation uses OpenCode's `subagent` or `task` tool when present in the active session's tool schema; otherwise OCPT degrades gracefully to parent-executed structured role guidance. Direct worker-to-worker messaging is not assumed; conflict reconciliation is parent-mediated.

## Integration contracts

OCPT checks effective IDs and required property names on the current request's tool schemas. A name alone does not activate an integration. It adds guidance only for matching tools; the model uses the live definitions, so calls follow the normal host validation and permissions. Tools only visible inside another tool's catalog, aliased beyond the known IDs or hidden from this agent may not be recognized. There are no duplicate search, execution, review, memory or compaction registrations.

- **CodeGraph:** prefer `codegraph_codegraph_explore`/`codegraph_explore` with `projectPath` and `query` when `.codegraph` exists at the location. Otherwise use scoped search. OCPT never creates an index.
- **AFT:** prefer `aft_search`, `aft_inspect` or `aft_outline` and `aft_safety` where applicable, and existing read/shell slots. Recognize `background` and `bash_watch.taskId` rather than starting a competing job manager. Use ordinary OpenCode tools if absent.
- **Magic Context:** suggest `ctx_search`/`ctx_expand` for relevant historical questions. Only lasting project facts belong in `ctx_memory`; deferred intentions go to `ctx_note`. Treat recalled material as historical, not authoritative. OCPT neither accesses its database nor operates `ctx_reduce` or its context lifecycle.
- **Plannotator:** if requested and available, record a wait and use the installed `plannotator` tool with `action: "annotate"`, a saved plan target and `gate: true`. The existing UI owns the user's decision. Resume explicitly after feedback. No CLI fallback or automatic approval.
