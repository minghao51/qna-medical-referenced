# Agent pickup: separation of concerns and DRY consolidation of the PR #3 change set

## Read first

1. Repository `AGENTS.md` and `.planning/codebase/*` (architecture, conventions, testing).
2. [Audit findings](20261221-soc-dry-audit-findings.md): what was measured and verified.
   Mind the legend — **[V]** verified by the orchestrator, **[R]** reviewer-reported with
   `file:line`, **[D]** detector output. Confirm **[R]** items before acting on them.
3. [Implementation specification](20261221-soc-dry-implementation-plan.md): the contract
   ("identical functionality"), the eleven rules of engagement, phases P0 to P6, gates,
   risks and measures of done.
4. The existing [maintainability handoff](maintainability-agent-handoff.md) and its
   [implementation specification](maintainability-implementation-plan.md). Items M7 (pure
   frontend stream parser), M8 and M9 (extraction) and M10 (serving metadata) neighbor this
   work: check their status before starting and do not duplicate or contradict them.
   Historical work is not unimplemented just because an older plan lists it.
5. `assets/svg/implementation-map.md`: the recorded design intent per file for the change
   set being refactored.
6. The [migration decision register](migration/decisions.md): owner decisions belong there.

Baseline: `main` at `75f0128` (PR #3 merge), clean at review start and end. These three
planning documents are an uncommitted diff unless the owner commits them. Recheck
`HEAD`/`git status`; never discard existing work. **No application implementation was
performed by the audit.**

## Suggested first message / approval request

> I have read the audit findings and the implementation specification. I propose **P0
> only**: shared frontend test fixtures and a default-deny route guard, backend HTTP
> contract fixtures generated from the unchanged server, explicit route tests for the
> evaluation `run_dir` endpoints, and direct tests of the existing pure lib modules. I
> will not change anything under `src/` or `frontend/src/`, dependencies, data, providers,
> auth policy or deployment posture. When the P0 gates are green I will report the
> evidence and propose P1 separately. May I proceed?

Do not interpret a pickup of this handoff as approval to implement every phase. Each phase
is proposed and approved on its own evidence (see "Decision gates"). Decision-gated items
need a specific approval, not a broad implied yes.

## Current evidence (measured 2026-12-21 on `75f0128`)

- Static gates: all pass (`bash scripts/check_backend.sh lint`: Ruff, format, mypy,
  import-linter with 4 contracts kept, Bandit, docs consistency).
- Backend, in an environment with the `evaluation` group: **2,362 passed, 10 skipped, 115
  deselected**, total coverage 81%.
- Backend in the shared `.venv`: 2 false failures and 14 extra skips, because `deepeval`
  and `chonkie` are not installed there. That is an environment effect, documented in the
  findings, section 1. Do not "fix" tests for it and do not run `uv sync` in the shared
  `.venv`.
- Frontend: `bun run check` and `bun run build` pass; Playwright **117 collected, 108
  passed, 9 skipped** (the skips are opt-in live-backend cases).
- Scope of the consolidation, with file:line in the findings: 5 identical copies of the
  unauthorized predicate; 6 copies of the finite-count formatter (three named `count`, one
  with a different fallback); a duplicated
  34-line report-selection controller; 3 copies of the backend auth guard; a catalog
  vocabulary defined twice with no import link; the experiment artifact service living in
  a route module; 45 identical CSS rules across components; only 9 pure lib exports tested
  directly; no route tests for the run-scoped evaluation endpoints.

## Hard boundaries

- No change to HTTP status codes, bodies, headers, the SSE protocol, rendered text, URLs or
  error states. Differing literals between duplicated copies become explicit parameters,
  never a unified default.
- No new dependencies, no new import-linter ignore patterns, no change under `data/`, no
  provider or hosted-export calls, no live tests, no deployment, image publish, data or
  index mutation.
- No secrets, identifiers or private chat content in reports, fixtures or logs. Scratch
  files go under `/tmp`. Contract fixtures are built from synthetic temporary artifacts,
  never from the repository `data/` tree.
- Defects listed in the findings (clipboard rejection, the conditional warning test, the
  unhandled malformed-config error, the judge fallback session, the demo-env file
  permissions, the check/open race) are **pinned, not fixed**, unless a decision approves a
  fix. A fix is always its own commit with its own test.
- Preserve the tree: no reset, clean, stash or checkout of existing work; no commit unless
  asked.

## Minimum safe commands

```sh
# static gates
bash scripts/check_backend.sh lint
# backend tests with the evaluation group, without touching the shared .venv
UV_PROJECT_ENVIRONMENT=/tmp/qna-scratch-venv uv run --frozen --group evaluation python -m pytest \
  -m 'not slow and not live_api and not live_openrouter and not e2e_real_apis and not deepeval and not network' -q
# coverage per changed module (optional, same environment)
UV_PROJECT_ENVIRONMENT=/tmp/qna-scratch-venv uv run --frozen --group evaluation python -m pytest \
  -m 'not slow and not live_api and not live_openrouter and not e2e_real_apis and not deepeval and not network' \
  --cov=src --cov-report=term-missing:skip-covered -q
# frontend
cd frontend && bun install --frozen-lockfile && bun run check && bun run build && bun run test
```

Use targeted tests first; run the full gates before proposing each commit. Numbers only
grow from the baseline above. Do not call `uv sync` in a shared working environment.

## Decision gates

Defaults are what the plan assumes when the owner has recorded nothing. Full statements are
in the findings, section 9.

| # | Question | Default | Needed by |
|---|---|---|---|
| D1 | Unify the chat and workspace source-type label vocabularies? | Preserve both via a vocabulary parameter | P1.2 |
| D2 | Unify the `formatCount` fallback (`N/A` versus `unavailable`)? | Preserve via a required `missing` parameter | P1.1 |
| D3 | Unify catalog unit pluralization at count 0 and 1? | Preserve | P2.2 |
| D4 | Was replacing the `/documents` page with `/evidence` intentional? | Treat current behavior as the baseline | P2.3 |
| D5 | Simplify the `filteredCounts` rendering gate? | Leave it | P2.3 |
| D6 | `classifyStreamOutcome` is tested but unused by the app. | Extract the page's real logic into a tested reducer, then delete the unused export | P1.6 |
| D7 | Should loaders abort requests on destroy? | Keep sequence-guard-only; abort is a separate change | P1.3, P1.4 |
| D8 | Introduce a typed `ApiError` with identical message strings? | Introduce; keep the message-regex classification | P1.3 |
| D9 | Make the three read routers follow the route-to-usecase pattern, with a scoped import-linter contract? | Yes (a smaller alternative is described in the plan) | P3.4 |
| D10 | `get_experiment_config` fails unhandled on malformed YAML. | Preserve here; fix in a separate approved change | P3.3 |
| D11 | Add response models to untyped endpoints? | Only behind the contract fixtures, one endpoint at a time | P3.7 |
| D12 | Bound the L6 record read before allocation? | Approve (observable behavior unchanged) | P4.2 |
| D13 | Single effective-roles resolver? | Defer to its own change after parity tests | P4.7 |
| D14 | Judge fallback session per instance or per evaluation run? | Preserve today; record as a known limit | P4.8 |
| D15 | Consolidate the 45 identical CSS rules into one stylesheet? | Approve, gated on computed-style equality at two widths | P5 |
| D16 | Harden `scripts/prepare_demo_env.py` and test it? | Approve | P6.1 |
| D17 | Pin GitHub Actions by commit SHA? | Approve | P6.2 |
| D18 | Adopt a frontend unit-test runner? | Keep pure-helper tests in the Playwright runner | all |
| D19 | Where does `evaluate-single` orchestration live? | `src/evals/assessment/`, reached through a usecase | P3.5 |

## Work and review protocol

- Two tracks after P0 — frontend (P1, P2, P5) and backend (P3, P4, P6) — share no source
  files. One file owner at a time; never two agents on `types.ts`, `api.ts`, the layout,
  `pyproject.toml`, workflow or settings files at once.
- Tests first, per seam; one seam per commit; move verbatim before parameterizing (plan
  rules 1, 2, 8, 9). No drive-by cleanup.
- Existing tests pass unchanged. The only permitted test edits are re-pointing an import
  to a moved pure module, each listed in the commit message. Route-module constants that
  tests patch stay in place and are passed into moved procedures as parameters.
- The parent owns the final gates, diff review, staging, commit and push. Workers do not
  commit, reset or stash, alter dependencies, or act on remote services.
- Every task report includes: changed files, acceptance evidence (exact commands and
  numbers), limitations, a check that nothing under `data/` was written, rollback, and the
  next approval request.
- **Stop and report** on: any contract-fixture or CSS-baseline mismatch; any test edit not
  of the permitted kind; a new import exemption; a need for a new dependency; any
  temptation to unify behavior that today differs.
- Do not substitute a numerical grade for evidence, and do not give day estimates.

## Phase checklist

- [x] **P0** Proof foundation — implementation in `729e43d` (backend) and `a479b17`
      (frontend). Tests only.
- [x] **P1** Frontend model layer — implementation in `6c729de` (P1.1–P1.4, P1.7),
      `13ee577` (P1.5) and `c19becd` (P1.6).
- [x] **P2** Frontend view/controller split — implementation in `c17a01f` (P2.1–P2.4),
      `6976115` (P2.5–P2.8) and `edc47e8` (P2.3 review fix).
- [x] **P3** Backend presentation — implementation in `6e4cd02`. `evaluate-single` maps 503
      only for dependency-load failure (review fix).
- [x] **P4** Backend services — implementation in `505be67`. P4.7 deferred (D13); P4.8
      preserved unchanged (D14).
- [x] **P5** Shared CSS — implementation in `89d4ae6`. 27 of 37 recomputed duplicate rule
      keys moved; 10 left scoped with reasons. Computed-style baseline committed.
- [x] **P6** Tooling — implementation in `88b529f` (IDN fix included).

## Final delivery format

1. Implemented slices and commit IDs (if the owner approved commits).
2. Exact test, static and browser commands with outcomes.
3. Measured coverage per changed module, Playwright counts, and the status of the HTTP
   contract fixtures and the CSS baseline (identical to `75f0128` or not).
4. Detector output before and after, plus the mechanical absence checks listed in the plan.
5. Open decision gates, environmental blocks and residual risks.
6. Updated checklist above and links to any docs changed.

Do not mark a gated task done because its implementation was skipped.

## Known defects this work pins but does not fix

Listed with evidence in the findings: unhandled clipboard rejection (FE-X1), a conditional
assertion in `quality-metrics.spec.ts` (FE-X2), the unhandled malformed-config error in
`get_experiment_config` (BE-X2), one fallback judge session per instance (BE-X3), the
demo-env secret file's permission window and path policy (BE-X4), the check/open race in
`_safe_file` (BE-X5). The L6 line-size guard that runs after allocation (BE-X1) was
addressed under approved D12 in P4.2 (`505be67`), with observable counts unchanged.

## How this package was produced

Eight read-only reviewer slices plus an independent duplication detector; every material
claim was re-read by the orchestrator before being marked **[V]**. An optional, non-gating
advisory was requested from the reviewer under the project's escalation policy and its
advice arrived and was incorporated; an independent plan was drafted by the planner agent
and cross-checked against this one. Neither is an approval of anything.

## Progress log

### 2026-12-21 — owner approved the full P0–P6 scope; all phases implemented

Every phase was implemented with tests first per seam and reviewed by a reviewer
subagent. Commits on `main` (after the plan-docs commit `b2d966e`, not pushed at the
time of writing):

| Phase | Commit | Scope |
|---|---|---|
| P6 | `88b529f` | demo-env script hardening + 52 tests, action SHA pins, role-variable inventory |
| P0 backend | `729e43d` | HTTP contract capture + 6 recorded fixtures, run-scoped evaluation route tests |
| P0 frontend | `a479b17` | shared Playwright fixtures/helpers, default-deny routing, 31 pure lib tests |
| P1 base | `6c729de` | `format.ts`, `labels.ts`, `ApiError`/`isUnauthorized`, `client-resource.ts`, `eval.ts` split |
| P1.5 | `13ee577` | report-selection controller shared by evaluations and features pages |
| P1.6 | `c19becd` | chat stream reducer + chat view model; removed test-only `classifyStreamOutcome` |
| P3 | `6e4cd02` | single auth guard, artifact error translation, `experiment_artifacts` usecase, route→usecase boundary + import-linter contract, `single_evaluation.py`, single-sourced vocab, 10 typed responses, OpenAPI 400s |
| P4 | `505be67` | `bounded_files.py`, bounded L6 framing, catalog by kind, artifact service split into reader/history/ablation, document projection + usecase, retry plan, judge constructor |
| P2.1–P2.4 | `c17a01f` | feature-evidence model/content, research view-model, evidence utils, `ResearchResourceState` |
| P2.5–P2.8 | `6976115` | experiments/ablation/pipeline helpers, shared confidence types |
| P2.3 fix | `edc47e8` | preserve list-page PDF location formatting via `normalizePage` parameter |
| P5 | `89d4ae6` | 27 identical CSS rule keys consolidated into `research.css`; computed-style baseline gate |

Final gates (re-run after P5, working tree clean):

- `bash scripts/check_backend.sh lint` under the evaluation env: exit 0 (ruff, 398 files
  formatted, mypy clean on 180 source files, import-linter **5 kept / 0 broken**, bandit,
  docs consistency).
- Backend full suite: **2,463 passed, 10 skipped, 115 deselected**.
- HTTP contract fixtures: unchanged (`git status` clean); contract suite 14 passed.
- `bun run check`: 0 errors, 0 warnings; `bun run build`: success.
- `bun run test`: **272 collected, 263 passed, 9 skipped** (baseline 117/108/9).
- CSS computed-style baseline: 16 routes × desktop/mobile, passes; byte-identical under
  normal runs (only `QNA_RECORD_CSS=1` writes it).

Decisions and deviations recorded during implementation:

- D9 applied with the scoped contract; `allow_indirect_imports = true` is used so the
  contract checks direct route imports only (routes legitimately call `src.usecases`).
- P3.7: typed responses added for 10 endpoints; raw archived payloads remain `dict[str, Any]`
  (`/experiments/{name}/results`, `/experiments/{name}/config`, `/evaluation/latest`,
  `/evaluation/run/{run_dir}`, `/evaluation/steps/{stage}`, `/documents/{doc_id}`).
- P3 also de-duplicated a fourth auth-guard copy in `routes/config.py`; P3.3's
  `build_evaluation_service` takes an optional `comprehensive_ablation_dir` to preserve
  test monkeypatches of the route `Path`.
- P2.1 content module lives at `frontend/src/lib/content/feature-evidence-content.ts`
  (not `lib/data/`, which is excluded by the root `data/` ignore rule).
- P2.5 left the eval page controller in place: its URL/run/tab mechanics are not
  identical to the P1.5 report controller.
- P2.6 moved `getPipelineStepDetails` from `PipelineFlowDiagram` and detail helpers from
  `PipelinePanel` into `lib/utils/pipeline.ts`; `extractRetrievalConfig` stays in
  `chat-view-model.ts` and is re-exported from `pipeline.ts`.
- P1.1 deleted the unused `formatPercent` export in `format.ts` (and its two P0.3
  characterization assertions, a planned dead-code removal; the Playwright count
  reflects that −1 alongside the added pins).
- P4.7 deferred per D13; P4.8 unchanged per D14; uncapped JSON readers left uncapped.
- P5 left 10 rule keys scoped (`.eyebrow` conflicting variants, `.page-header`,
  `.subtitle`, `h1`, `dt`, `.action-links a:hover`, `.source-link:hover`,
  `.kv-row:last-child`) and moved 27. The baseline was regenerated after consolidation to
  include the consolidated declared-property set and the comparison now rejects unexpected
  properties; equality against the pre-consolidation baseline was verified first
  (0 value diffs on all common properties).
- Reviewer findings fixed before final gates: P3 `evaluate-single` 503 wrapping (now only
  dependency-import failure), P0 backend success-status assertions, P2.3 evidence list
  page location, P5 unexpected-property comparison, P6 IDN origins.
- Pre-existing Pyright diagnostics in `scripts/*` and `src/evals/synthetic/generator.py`
  (untouched since before the audit baseline `75f0128`) were observed and left unchanged;
  the repo gates (mypy/ruff/import-linter/tests) are clean.
- Environment reminder: run backend commands with
  `UV_PROJECT_ENVIRONMENT=/tmp/qna-audit/venv-eval uv run --frozen --group evaluation ...`;
  the shared `.venv` still lacks the `evaluation` group.

Next approval request: none required for P0–P6 as scoped; remaining follow-ups are the
pre-existing defects listed above and P4.7 (effective-roles resolver) whenever the owner
wants to schedule it.
