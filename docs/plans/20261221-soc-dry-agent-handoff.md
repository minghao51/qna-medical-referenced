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

- [ ] **P0** Proof foundation — test support, default-deny routing in every browser spec,
      HTTP contract fixtures recorded on `75f0128`, route tests for every run-scoped
      evaluation handler, direct tests of existing pure lib exports. No production change.
- [ ] **P1** Frontend model layer — `format.ts`, `labels.ts`, `ApiError`/`isUnauthorized`,
      request sequencing, report-selection controller, chat stream reducer and chat
      view-model, `eval.ts` split with re-exports.
- [ ] **P2** Frontend view/controller split — feature evidence, dataset view-model,
      evidence browser, shared load notices, evaluation/ablation/experiments formatting,
      pipeline projection, chat page re-pointed, shared types.
- [ ] **P3** Backend presentation — single auth guard, single error translation, experiment
      artifacts out of the route, route-to-usecase pattern plus contract, `evaluate-single`
      orchestration moved, vocabulary single-sourced, response models behind fixtures,
      OpenAPI 400s documented.
- [ ] **P4** Backend services — confined reads, bounded L6 framing, `research_catalog` by
      kind, `artifact_service` by responsibility, document projection, pydantic-ai retry
      plan and judge wrappers; P4.7 and P4.8 only if approved.
- [ ] **P5** Shared CSS for the 45 identical rules, gated on computed-style equality.
- [ ] **P6** Tooling — demo-env script hardening with tests, action SHA pins, role-variable
      inventory in `docs/configuration.md`.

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
`_safe_file` (BE-X5). The L6 line-size guard that runs after allocation (BE-X1) is fixed
only if D12 is approved.

## How this package was produced

Eight read-only reviewer slices plus an independent duplication detector; every material
claim was re-read by the orchestrator before being marked **[V]**. An optional, non-gating
advisory was requested from the reviewer under the project's escalation policy and its
advice arrived and was incorporated; an independent plan was drafted by the planner agent
and cross-checked against this one. Neither is an approval of anything.

## Progress log

No implementation yet. Append one entry per approved phase: commit IDs, gate numbers,
fixture/baseline status, deviations and the next approval request.
