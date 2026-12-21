# Audit findings: separation of concerns and DRY in the PR #3 change set

**Date:** 2026-12-21. **Range audited:** `faa9343..75f0128` (PR #3, merge of
`design/evidence-led-redesign`; 153 files, +18,361/-1,984). **Tree:** `main` at
`75f0128`, clean at review start and end. **Every line number below refers to that
commit.** No application code was changed by this audit.

Companion documents: [implementation specification](20261221-soc-dry-implementation-plan.md)
(the phased plan) and [agent pickup handoff](20261221-soc-dry-agent-handoff.md)
(where to start). The owner's requirements were: full separation of concerns
("MVC architecture"), full DRY (identical code in one procedure, similar code in one
parameterized procedure), and test coverage that guarantees identical functionality.

## How to read the evidence

- **[V]** re-read or measured by the orchestrator: the cited lines were opened, or the
  number comes from a detector/test run made during this audit.
- **[R]** reported by a reviewer with `file:line` evidence and consistent with the
  orchestrator's structural checks, but not re-read line by line. Confirm before acting.
- **[D]** produced by the duplication detector over the changed files (normalized,
  comment-insensitive lines, 6+ substantive lines per block). It is a lower bound:
  patterns that interleave differing lines are not counted.
- **Consolidate by body, not by name.** A census by function name undercounts: three of the
  six count formatters (FE-I2) are named `count`. Before consolidating any family, search
  for the body pattern.

Eight reviewer slices (chat surface, research routes, evidence/legacy pages, frontend
lib, frontend tests, backend app layer, backend evals, serving/ops) plus an independent
duplication detector were used. Findings below were consolidated and de-duplicated; the
raw reviewer reports are working files and are not part of the repository.

## 1. Baseline (measured on `main` @ `75f0128`)

| Gate | Command | Result |
|---|---|---|
| Static | `bash scripts/check_backend.sh lint` | PASS: Ruff, format (372 files), mypy (167 files), import-linter (4 contracts kept, 22 sanctioned imports), Bandit (no issues), docs consistency |
| Backend tests (authoritative) | isolated env with the `evaluation` group, fast selection + coverage | **2,362 passed, 10 skipped, 115 deselected**, total coverage 81% |
| Backend tests (shared `.venv`) | `bash scripts/check_backend.sh coverage` | 2,356 passed, 15 skipped, **2 failed** — environment effect, see below |
| Frontend types/build | `cd frontend && bun install --frozen-lockfile && bun run check && bun run build` | PASS |
| Frontend tests | `cd frontend && bun run test` | **117 collected, 108 passed, 9 skipped** |

**Environment effect (not a regression) [V].** The shared `.venv` does not contain the
`evaluation` dependency group (`deepeval`, `langchain*`) or `chonkie`. CI installs it
(`uv sync --dev --frozen --group evaluation`, `.github/workflows/ci.yml:40`). Without it,
`src/evals/assessment/answer_eval.py:474` catches the resulting `ModuleNotFoundError`
before the synthetic `ValueError` in
`tests/unit/evals/test_metric_construction_lifecycle.py` can surface, so
`test_partial_default_metric_construction_closes_every_registered_judge[True/False]`
reports "DID NOT RAISE". That test file, `metrics/medical.py` and `answer_eval.py` are
not in the change set (last changed in `9802e5d`). The 14 extra skips are 3 DeepEval and
11 chonkie imports. In the isolated environment the same selection is fully green, with
only chonkie-related skips remaining.

To reproduce the authoritative backend run without touching the shared `.venv`:

```sh
UV_PROJECT_ENVIRONMENT=<scratch-dir> uv run --frozen --group evaluation python -m pytest \
  -m 'not slow and not live_api and not live_openrouter and not e2e_real_apis and not deepeval and not network' \
  --cov=src --cov-report=term-missing:skip-covered -q
```

Do not run `uv sync` in the shared `.venv` for this: it can remove optional packages.

## 2. Shape of the change

- 28 changed Svelte components hold **11,540 lines: 2,656 script, 3,240 markup, 5,644
  scoped CSS** — 49% of the changed frontend lines are component-local CSS. The largest:
  `routes/ask/+page.svelte` 521/326/805, `lib/components/PipelinePanel.svelte` 91/272/536,
  `routes/research/features/+page.svelte` 263/243/342. [D]
- All 13 route pages load data client-side in `onMount`; the only `+page.server.ts` files
  (`routes/documents`, `routes/research`) are redirects. No research, evidence or
  workspace loader registers `onDestroy`/`AbortController`, and `lib/utils/api.ts` accepts
  no abort signal. [V]
- Only `routes/ask/+page.svelte` calls `fetch` directly (the chat stream). [V]
- Coverage of changed backend modules, measured with the `evaluation` group present [V]:

| Module | Stmts | Miss | Cover |
|---|---:|---:|---:|
| `src/app/routes/evaluation.py` | 133 | 28 | **79%** |
| `src/app/routes/experiments.py` | 139 | 20 | 86% |
| `src/app/routes/documents.py` | 40 | 6 | 85% |
| `src/app/routes/research.py` | 32 | 1 | 97% |
| `src/app/schemas/research.py`, `src/usecases/runtime_config.py` | — | 0 | 100% |
| `src/evals/artifact_service.py` | 328 | 53 | 84% |
| `src/evals/research_catalog.py` | 301 | 35 | 88% |
| `src/evals/deepeval_models.py` | 373 | 55 | 85% |
| `src/evals/pydantic_ai_judge.py` | 53 | 6 | 89% |
| `src/infra/llm/pydantic_ai_client.py` | 205 | 40 | **80%** |
| `src/ingestion/indexing/listing.py` | 52 | 7 | 87% |
| `src/cli/preflight.py` | 156 | 32 | 79% |
| `scripts/prepare_demo_env.py` | not measured (`--cov=src` only) | | |

## 3. Frontend findings

### 3.1 Separation of concerns

| ID | Finding | Evidence |
|---|---|---|
| FE-S1 | The chat page script interleaves controller, transport, protocol and model logic. Concerns: view state 21-57; history/health loading 59-90; scroll/auto-follow 92-103; lazy component imports 105-121; stream lifecycle with SSE decode, JSON parse and error formatting 123-265; keyboard/inspection/retry/stop 267-319; derived turns 321-342; context sync 344-350; clear/copy 352-377; display helpers 379-442; source tabs 444-453; source normalization, dedupe and chart shaping 455-522. Markup 525-848, CSS 849-1655. | `frontend/src/routes/ask/+page.svelte` [V] |
| FE-S2 | `eval.ts` holds three concerns: metric validation/format/delta/coverage (15-130); run-date/history labels (133-233); drill-down UI state (235-251). | `frontend/src/lib/utils/eval.ts` [V] |
| FE-S3 | Feature-evidence projection and its row type live in the route (20-43, 144-194) while the component re-declares a `Row` type (2-17). | `routes/research/features/+page.svelte`, `lib/components/FeatureEvidence.svelte` [R], [D] for the duplicated field list |
| FE-S4 | Evaluation run selection (latest/history/run URL state, refresh orchestration) is route-local (44-70, 105-122, 124-190, 192-260). | `routes/eval/+page.svelte` [R] |
| FE-S5 | `PipelinePanel` mixes a modal controller (11-27, 42-93), data projection (29-40), view (95-364) and 536 lines of CSS (365-902). | `lib/components/PipelinePanel.svelte` [R] |
| FE-S6 | The evidence list keeps request state, URL/pagination state and formatting in the page (9-34, 36-59, 61-134). | `routes/evidence/+page.svelte` [R] |
| FE-S7 | `api.ts` flattens every API error to a string (429 is the only special case, 32-48; throws `Error`, 57-65), so pages infer authorization failures with a message regex. `fetchHealthStatus` and `clearHistory` bypass the shared request core (72-93). | `frontend/src/lib/utils/api.ts` [R]; absence of abort-signal support [V] |
| FE-S8 | Type escapes (`any`/`unknown`/index signatures) remain at `types.ts` 35, 111, 118, 122, 139, 200-214, 289-322, 576, 584, 596-601, 716, 723, 744, 749, 762. The new catalog DTOs (619-691) and document additions (709-718) do match the backend schemas. | `frontend/src/lib/types.ts` [R] |

### 3.2 DRY — identical code

| ID | One procedure should own | Copies |
|---|---|---|
| FE-I1 | Unauthorized-message predicate (same regex over the error message) | `routes/+page.svelte:33`, `routes/research/evaluations/+page.svelte:50`, `routes/research/features/+page.svelte:125`, `routes/research/datasets/+page.svelte:20`, `routes/research/datasets/[datasetId]/+page.svelte:41` — 5 identical copies [V] |
| FE-I2 | Finite-count formatter (finite check + `en-US` locale) | **Six copies**: named `formatCount` at `routes/+page.svelte:37`, `routes/research/evaluations/+page.svelte:54`, `routes/evidence/+page.svelte:36`; named `count` at `lib/components/MeasurementCoverage.svelte:18`, `lib/components/DatasetDetail.svelte:17`, `routes/research/datasets/+page.svelte:24`. Five return `N/A`; `routes/evidence/+page.svelte:36` returns **`unavailable`** [V] |
| FE-I3 | `percent(part, whole)` (zero for non-positive denominator, clamped to 0-100) | `routes/+page.svelte:66`, `lib/components/MeasurementCoverage.svelte:24` [V] |
| FE-I4 | `formatReportDate(value)` (`en-GB` options, invalid input echoed, missing text) | `routes/+page.svelte:43`, `routes/research/evaluations/+page.svelte:60` [V] |
| FE-I5 | `requestedReportFromUrl()` | `routes/research/evaluations/+page.svelte:71-74` and `routes/research/features/+page.svelte:129-132` [D], [R] |
| FE-I6 | Report-selection controller (URL `report` param, preferred/first selection, detail load, error classification, stale-response sequence guard): 20 identical lines, 34 literal-parametric lines, one 19-line structural twin | `routes/research/evaluations/+page.svelte:71-150` and `routes/research/features/+page.svelte:129-260` [D], [R] |
| FE-I7 | `formatScore` | Defined in `lib/utils/format.ts:1` (imported only by `lib/components/PipelinePanel.svelte:5`, seven call sites) and duplicated inline in `lib/components/DocumentInspector.svelte:21`. Separately, `formatPercent` is defined in `lib/utils/format.ts:5` with **no importers** and in `lib/utils/eval.ts:15`, which is the one in use (11 importing files) [V] |
| FE-I8 | Source-type label lookup | `routes/ask/+page.svelte:423-431` and `routes/+page.svelte:54-64`: the lookup is the same, the **vocabularies differ** (see FE-M1) [V] |

Repeated function names across files (identical versus similar must be confirmed per pair
before consolidating) [V]: `handleKeydown` x4 (`TabNav.svelte:17`, `AppNav.svelte:55`,
`DrillDownModal.svelte:23`, `ask/+page.svelte:267`); `loadPage` x3 (`evaluations:115`,
`features:225`, `evidence:79`); `createChart` x3 (`MetricChart.svelte:52`,
`SourceDistributionChart.svelte:25`, `CategoryBreakdownChart.svelte:28`); `loadHistory`
and `loadHealth` (`eval/+page.svelte:147,159` and `ask/+page.svelte:59,79`); `getChartData`
(`experiments/+page.svelte:40`, `eval/ablation/+page.svelte:107`); `syncUrl`, `selectReport`
and `loadReport` (evaluations and features).

Test seams that constrain how backend code may move [V]: tests patch
`src.app.routes.experiments.EXPERIMENTS_DIR` and `OUTPUTS_DIR`
(`tests/unit/app/test_new_routes.py:265-339`) and `src.app.routes.evaluation.EVALS_DIR`
and `LATEST_POINTER`. Those route-module constants must remain the configuration inputs:
moved procedures receive them as explicit parameters.

### 3.3 DRY — similar code (one parameterized procedure)

| ID | Procedure | Copies and what varies |
|---|---|---|
| FE-M1 | Source-type labels | Chat (`ask/+page.svelte:423-431`: `reference_csv` is "Reference CSV", fallback title-case) versus workspace (`routes/+page.svelte:54-64`: `reference_csv`/`csv`/`reference` are "Lab reference", fallback underscore-to-space). **User-visible text differs today** [V]. |
| FE-M2 | Metric number formatting | `routes/experiments/+page.svelte:36-38` (`fmtNum`, 4 digits or em dash) and `:246-258`; `routes/eval/ablation/+page.svelte:125-135`, `:282-303`; versus `lib/utils/eval.ts:15-66` (`formatDecimal`, configurable digits/suffix). Varies: digits, suffix, missing text [R]. |
| FE-M3 | Loading/unauthorized/missing/unsupported/error notices | `routes/research/evaluations/+page.svelte:196-227` and `routes/research/features/+page.svelte:304-332`. Varies: copy and link target (`/eval` versus `/experiments`) [R]. |
| FE-M4 | Catalog unit pluralization and quantity | `routes/research/datasets/+page.svelte:30-45` versus `lib/components/DatasetDetail.svelte:23-30`. Varies: singular/plural at count 0 and 1 [R]. |
| FE-M5 | Evidence display name/location/type formatting | `routes/evidence/+page.svelte:42-59`, `:238-248`; `routes/evidence/[id]/+page.svelte:18-26`, `:106-119`. Varies: fallback and available fields [R]. |
| FE-M6 | Turn numbering | `routes/ask/+page.svelte:280-286` (loop) and `:321-334` (filtered prefix) count assistant messages independently [R]. |
| FE-M7 | Label maps | `PipelineFlowDiagram.svelte:51-60`, `FlowNode.svelte:28-36`, `StrategyCard.svelte:18-25`, `metric-definitions.ts:5-13`, `routes/settings/+page.svelte:13-17`. Varies: vocabulary; consolidate only identical vocabularies [R]. |

### 3.4 Dead or unused

- **FE-D1 [V].** `classifyStreamOutcome` (`frontend/src/lib/utils/sse.ts:60`) is exported
  and unit-tested (`frontend/tests/sse.spec.ts:42-61`) but **never imported by application
  code**. The chat page classifies frames inline (`ask/+page.svelte:180-265`), so the
  tested path is not the shipped path.
- **FE-D2 [V].** `filteredCounts` (`routes/evidence/+page.svelte:17`, assigned at `:92`)
  is used only as a truthiness gate at `:217`; the rendered value is `total`.

### 3.5 Defects noticed

- **FE-X1 [V].** `copyMessage` (`ask/+page.svelte:373-377`) awaits
  `navigator.clipboard.writeText` without a catch: a denied clipboard leaves an unhandled
  rejection and no user feedback.
- **FE-X2 [V].** `frontend/tests/quality-metrics.spec.ts:212-227` asserts the warning
  style only inside `if (numericValue > 10)`, so it can pass without asserting anything.
- **FE-X3 [R].** The `/documents` to `/evidence` move replaced the list page's modal
  inspection, raw source-class column and 50-item paging with a separate detail route,
  mobile 12-item pages and offset URLs. `assets/svg/implementation-map.md` section 4
  records that as the intended replacement. "Identical functionality" in this plan means
  identical to the **current** (`75f0128`) behavior; the owner should confirm that the
  dropped affordances were intentional (decision D4).

## 4. Backend findings

### 4.1 Separation of concerns

| ID | Finding | Evidence |
|---|---|---|
| BE-S1 | `routes/experiments.py` contains an artifact service in the presentation module: `_safe_file` 40, `_read_bounded` 47, `_report_schema` 58, `_report_entry` 73, `_find_yaml_configs` 112, `_find_output_reports` 127, `_associated_report_ids` 137, `_config_entry` 142. HTTP handlers start at 179. | `src/app/routes/experiments.py:19-176` [V] |
| BE-S2 | `evaluate_single_answer` performs evaluation orchestration (lazy DeepEval import, test-case and metric construction, per-metric execution and failure capture) inside the handler. | `src/app/routes/evaluation.py:523-594` [R]; handler location [V] |
| BE-S3 | The research router imports `src.evals.research_catalog` directly; `src/usecases/` holds only `chat.py` and `runtime_config.py`. | `src/app/routes/research.py:17` [V] |
| BE-S4 | `EvaluationService` is constructed per call through a module-local factory instead of the `dependencies.py` accessor convention. | `src/app/routes/evaluation.py:60-61` [V]; convention in `.planning/codebase/CONVENTIONS.md` |
| BE-S5 | Run-ID validation plus `InvalidRunDirectoryError` to 400 and `FileNotFoundError` to 404 translation is repeated per handler. | `src/app/routes/evaluation.py:44`, `:247-253`, `:370-374`, `:412-416`, `:457-461`, `:509-515` [R] |
| BE-S6 | Responses are untyped `dict[str, Any]` on the experiments, evaluation and documents routers, while the research router declares response models. | `experiments.py:180-191, 225-238`; `documents.py:36-41, 72`; many sites in `evaluation.py` [R] |
| BE-S7 | `research_catalog.py` (575 lines) mixes the source allowlist (96-187), confined reads (190-258), per-kind record validation (261-294), review-manifest counts (295), a multi-concern `_build_entry` (349-432: inventory, CSV IO, JSON snapshots, schema validation, counts), overlap analysis (442-469) and case projection (482-575). | `src/evals/research_catalog.py` [V structure] |
| BE-S8 | `EvaluationService` has 25 methods spanning run discovery (158-236), ablation normalization (264-300), history projection (314-399), run payload (401-434), run resolution (436-469), ablation workflows with hard-coded findings (475-607) and drill-down reads (609-688). | `src/evals/artifact_service.py` [V structure] |
| BE-S9 | One listing method performs Chroma access (38-58), item projection (60-80), facet counting (82-116) and index-digest validation (118-128). | `src/ingestion/indexing/listing.py` [R] |

### 4.2 DRY — identical code

| ID | One procedure should own | Copies |
|---|---|---|
| BE-I1 | Authenticated-request guard (`request.state.auth is None` then `HTTPException(401, "Missing X-API-Key header")`) | `src/app/routes/experiments.py:27-30`, `src/app/routes/evaluation.py:68-71`, `src/app/routes/research.py:30-33` [V] |
| BE-I2 | Catalog vocabulary (`CatalogKind`, `RecordUnit`, `Availability`, `AvailabilityReason`) | `src/app/schemas/research.py:9-28` and `src/evals/research_catalog.py:36-56`: 17 identical lines, **no import relationship**, so the API schema and the service vocabulary can drift apart [V], [D] |
| BE-I3 | Light/heavy judge model wrappers | `src/evals/deepeval_models.py`: 294-300 and 316-322; 380-386 and 403-409; 211-214 and 227-230; 485-487 and 504-506; 482-488 and 501-507; 248-254 and 433-439 [D] |

### 4.3 DRY — similar code (one parameterized procedure)

| ID | Procedure | Copies and what varies |
|---|---|---|
| BE-M1 | Retry prologue and prompt-argument assembly in the pydantic-ai client | `src/infra/llm/pydantic_ai_client.py`: `max_attempts = max(1, int(settings.retry.max_retries))` at 228, 263, 304, 347, 389 (generate, async generate, async stream, structured, async structured); argument blocks 243-249 and 279-285, 362-365 and 405-408. Varies: sync/async and plain/stream/structured. The sync and async loops stay separate by design [V], [D] |
| BE-M2 | Confined, size-capped file reads | `src/evals/research_catalog.py:231-246` and `src/app/routes/experiments.py:40-55` (both 5 MiB cap plus root confinement, implemented twice); `src/evals/artifact_service.py:138-140` and `src/evals/artifacts.py:86-94` read JSON with **no byte cap** [R] |
| BE-M3 | Report read, digest, JSON parse and schema classification | `src/app/routes/experiments.py:73-99` (list) and `:190-221` (detail). Varies: availability/error projection versus HTTP status [R] |
| BE-M4 | Query versus conversation fixture validation and per-kind dispatch | `src/evals/research_catalog.py:261-273` and `:276-292`; kind dispatch repeated at `:383-409` and `:553-562`. Varies: records key and count policy [R] |
| BE-M5 | Run-scoped step record/metric reads | `src/evals/artifact_service.py:609-623` and `:661-671`; L6 path resolution at `:625-629`. Run resolution is already centralized at `:436-469` [R] |
| BE-M6 | Document metadata projection | `src/ingestion/indexing/listing.py:60-79` and `src/app/routes/documents.py:81-97`. Varies: list preview versus detail content [R] |
| BE-M7 | "Effective roles" (generation provider/model, judge models, embeddings, caps) | Derived independently in `src/evals/deepeval_models.py` (`resolve_judge_provider` 454, `_generation_details` 519, `effective_roles` 587), `src/cli/preflight.py:32-45, 61-78, 153-177, 263-324`, `src/usecases/runtime_config.py:18-84`, `src/infra/llm/pydantic_ai_client.py:57-60, 123-157`, `src/evals/pydantic_ai_judge.py:78-97`. Function locations [V], per-line detail [R] |
| BE-M8 | Error taxonomy | Catalog defines standalone exceptions (`research_catalog.py:57-93`); `InvalidRunDirectoryError(ValueError)` at `artifact_service.py:21`; bare `FileNotFoundError`/`ValueError` at `:433, 468, 487, 615, 667, 670`; routes map a subset by hand. `src/core/exceptions.py` already defines `AppError`/`StorageError` [R] |

### 4.4 Defects and robustness

- **BE-X1 [V].** `src/evals/artifact_service.py:636-650`: the L6 reader iterates
  `for line in handle` and checks `len(line) > _MAX_JSONL_RECORD_CHARS` (1,000,000, line
  27) **after** Python has allocated the whole line. The read is bounded per record only
  after allocation and unbounded for newline-free input.
- **BE-X2 [V].** `src/app/routes/experiments.py:234-237`: `get_experiment_config` calls
  `raw.decode("utf-8")` and `load_experiment_file(...)` unguarded, so malformed UTF-8 or
  YAML becomes an unhandled error. The list path catches parse failures (`:161-165` [R]).
- **BE-X3 [V].** `src/evals/pydantic_ai_judge.py:87`: one `uuid4` is created per judge
  instance and reused as the fallback `x-opencode-session` for every callerless call
  (`_session_scope`, `:103-105`). The chat path binds the real session per request.
- **BE-X4 [V].** `scripts/prepare_demo_env.py`: the secret file is written with
  `write_text` and only then `chmod(0o600)` (`:98-99`), leaving a window at default
  umask; `--force` overwrites any existing target; `--target` accepts any path; the origin
  check is an `https://` prefix test (`:67-68`).
- **BE-X5 [R].** `_safe_file` (`src/app/routes/experiments.py:40-55`) resolves and checks,
  then opens the original path: a check/open race if local symlink replacement is in the
  threat model.

## 5. CSS duplication

**CSS-1 [D].** 5,644 scoped-CSS lines across 28 changed components contain 753 distinct
rules; **45 rules (same selector and same declarations) are repeated in more than one
component**:

| Rule | Components |
|---|---:|
| `.eyebrow` | 13 |
| `h1` | 12 |
| `dt`, `dd`, `.lede` | 6 each |
| `.page-header`, `.subtitle`, `.text-link` | 5 each |
| `h2`, `.sr-only` | 4 each |
| `.summary-grid`, `.report-meta`, `.badge`, `.panel-heading`, `.action-links` | 3 each |
| `.selection-bar` (plus `label`, `select`), `.selected-report`, `.selection-note`, `.report-caveat`, `.state-block` family | 2 each (evaluations and features; workspace and dataset detail) |
| `.kv-list`, `.kv-row`, `.table-wrap`, `.chart-card`, `.step-timing`, `.coverage-bar`, `.bar-measured`, `.bar-failed` | 2 each |

A further 52 declaration blocks are shared by different selectors across components.
Svelte scopes these rules per component, so consolidation needs shared global classes and
a computed-style equality check; see phase P5 of the plan.

## 6. Test coverage as a refactor safety net

### 6.1 Frontend

- **Pure logic directly tested [V]:** 9 exports from 4 modules — `SseDecoder`,
  `classifyStreamOutcome`, `normalizeApiBase`, `resolveApiUrl`, `normalizeMetricCoverage`,
  `aggregateMetricCoverage`, `calculateMetricDelta`, `normalizeLegacyArchive`,
  `primaryMetricKey` (`tests/sse.spec.ts`, `tests/research-metrics.spec.ts`).
- **No direct test [R]:** `lib/utils/format.ts`, `url.ts`, `export.ts`, `health-score.ts`,
  the confidence module, `conversation-state.svelte.ts`, the `eval.ts` date/history/label
  helpers (`parseRunDate` through `emptyDrillDownState`), `metric-definitions` tables and
  every `api.ts` request helper.
- **Network isolation [V]:** 1 spec of 16 installs a default-deny catch-all
  (`history-comparability.spec.ts`), although the design required unstubbed API traffic to
  be denied.
- **Unvisited routes [V]:** `/settings`, `/help`, `/docs/pipeline` have no `page.goto`;
  `/health` appears only in the width/h1 loop; `/eval/ablation` has no direct test.
- **Unpinned chat behaviors [R]:** stale-generation guard (`requestGeneration`), retry
  click, clear failure retaining history, message copy, malformed frame in the browser,
  `MAX_MESSAGE_LENGTH`, auto-follow scroll.
- **Unpinned research behaviors [R]:** empty catalog, dataset detail 401/404, overlap
  failure while detail succeeds, case generic error, invalid case ordinal, evaluation
  generic error versus 401, abort on destroy, formatter edge cases (invalid date, NaN,
  zero denominator, split-bar widths).
- **Skipped tests [R]:** the 9 skips are opt-in live-backend cases in `pipeline.spec.ts`.

### 6.2 Backend

- **No route-level tests [R]** for `/evaluation/run/{run_dir}`, `/evaluation/steps/{stage}`
  and `/records` with the new `run_dir` parameter, `/evaluation/l6/records` with `run_dir`,
  `/evaluation/ablation/full`, `/evaluation/answer-quality/{run_dir}`. These are exactly
  the handlers changed by the run-scoped selection work, and they account for most of the
  21 uncovered lines in `evaluation.py`.
- **Well covered:** research routes (`test_research_routes.py`), experiments routes
  (`test_new_routes.py::TestExperiments`), catalog internals (`test_research_catalog.py`),
  run-scoped service reads (`test_run_scoped_records.py`), document listing
  (`test_document_listing.py`).
- **Untested and unmeasured [V]:** `scripts/prepare_demo_env.py`.
- **Test-suite duplication [D]/[R]:** `mock_stream_chat_message` is defined four or more
  times in `tests/integration/app/test_app_security.py` (122, 261, 357, 405);
  `tests/unit/evals/test_pydantic_ai_judge.py` repeats its capture setup three times;
  frontend fixtures are copied across `dataset-catalog`/`readiness`,
  `accessibility`/`readiness`, `chat`/`pipeline` and
  `evaluation-coverage`/`feature-evidence`/`research-workspace`; evaluation API stubs
  recur in four specs.

## 7. Tooling and CI

- **OPS-1 [R].** Workflows reference actions by major tag, not commit SHA
  (`.github/workflows/ci.yml:14-16, 32-34, 53-55, 71-73, 88-90, 114`;
  `deploy-demo.yml:27, 50-60, 73`). There are no path filters, so no PR can skip a gate —
  keep that property.
- **OPS-2 [R].** Serving-role values are repeated across `config/settings.yaml:34-52, 63-79`,
  `docker-compose.yml:14-37` and `.env.demo.example:24-48`; the demo rate limits (30/5)
  differ from the compose defaults (60/12).

## 8. What is fine as is (do not touch)

- `createChatState()` is a per-layout factory (`lib/conversation-state.svelte.ts`, bound in
  `+layout.svelte`): no module-level user singleton and no SSR cross-user state. [R]
- `SseDecoder` is a pure, buffered, directly tested decoder (`lib/utils/sse.ts:7-50`). [V]
- `research.ts` delegates counts, validation and coverage aggregation to `eval.ts`; the
  catalog DTOs match the backend schemas. [R]
- The research router rejects path input, bounds paging with `Query`, uses response models
  and requires an authenticated request. [R]
- `EvaluationService.resolve_run_dir` (`artifact_service.py:436-469`) is the single run
  confinement authority and never falls back for an explicit missing run. [R]
- Catalog root resolution, symlink confinement and cap-before-parse
  (`research_catalog.py:231-258`); revision-bound case paging (`:533-575`). [R]
- Global-versus-filtered facet semantics in `listing.py:82-116` are intentional and tested.
  The new evidence page must not be "restored" to the old page's filtered total. [R]
- Chat session binding uses a token-reset `ContextVar` (`infra/llm/conversation_context.py`)
  and is request-scoped. [R]
- `research/methodology/+page.svelte` is intentionally static markup; `AppShell` is thin;
  `FeatureEvidence` is a bounded presentation component. [R]

## 9. Owner decisions required

Recommendations are the defaults the plan assumes when a decision is not recorded.

| # | Decision | Recommended default | Blocks |
|---|---|---|---|
| D1 | Source-type label vocabularies differ between chat and workspace (FE-M1). Unify, or preserve both? | Preserve both through a vocabulary parameter; unify only by a separate, approved behavior change | P1 |
| D2 | `formatCount` fallback differs (`N/A` versus `unavailable`, FE-I2). | Preserve via a `missing` parameter | P1 |
| D3 | Catalog unit pluralization differs at count 0/1 (FE-M4). | Preserve | P2 |
| D4 | Confirm the `/documents` to `/evidence` replacement (dropped modal inspection, raw class column, 50-item pages) was intentional (FE-X3). | Treat current behavior as the baseline | P2 |
| D5 | `filteredCounts` (`evidence/+page.svelte:17`) is used only as a rendering gate (FE-D2). Simplify it now? | Leave it in this refactor: the gate drives rendered output, so removing it is not purely mechanical | P2 |
| D6 | `classifyStreamOutcome` (FE-D1): wire it into the page or delete it? | Extract the page's real logic into a tested reducer, then delete the unused export and port its three tests | P1 |
| D7 | Should client loaders abort in-flight requests on destroy? Today they only guard against stale writes. | Keep sequence-guard-only inside this refactor; enable abort later as its own tested change | P1, P2 |
| D8 | Introduce a typed `ApiError` (status, detail, code) while keeping every error message string identical. | Introduce; classification still uses the existing message regex | P1 |
| D9 | Backend boundary (BE-S1, BE-S3): today `routes/chat.py` and `routes/config.py` call usecases, while `routes/research.py`, `routes/evaluation.py` and `routes/experiments.py` import `evals`/`experiments` directly. | Use the same route-to-usecase pattern for those three routers, plus an import-linter contract scoped to them; no new ignore patterns | P3 |
| D10 | Malformed experiment config currently produces an unhandled error (BE-X2). Choose 400/422 with the project's error envelope, or preserve. | Preserve inside this refactor; fix in a separately approved change with its own test | P3 |
| D11 | Add response models to the untyped experiments/evaluation/documents endpoints (BE-S6). | Only behind baseline-generated contract fixtures; assert key presence and nulls explicitly | P3 |
| D12 | Make the L6 record read bounded before allocation (BE-X1). Observable behavior for valid, malformed and oversized records is unchanged. | Approve | P4 |
| D13 | Single "effective roles" resolver (BE-M7). This touches serving metadata reported by preflight, the config API and evaluation. | Defer to its own change after parity tests pin every reported value; sequence with the existing M10 serving-metadata work | P4 |
| D14 | Judge fallback session identity: one per judge instance (today) or one per logical evaluation run (BE-X3). | Preserve today; record as a known limit unless the provider requires otherwise | P4 |
| D15 | CSS consolidation method for the 45 duplicated rules (CSS-1). | Shared global classes in one stylesheet, gated by computed-style equality on every route at desktop and 390px | P5 |
| D16 | Harden `scripts/prepare_demo_env.py` (BE-X4) and add tests. | Approve | P6 |
| D17 | Pin GitHub Actions by commit SHA (OPS-1). | Approve | P6 |
| D18 | Frontend unit-test runner: keep pure-helper tests in the Playwright runner (no new dependency), matching the design decision, or adopt the Vitest proposal from the maintainability plan M7. | Keep the Playwright runner | all |
| D19 | Where `evaluate-single` orchestration should live (BE-S2). | `src/evals/assessment/` with a thin usecase/handler boundary; HTTP status mapping stays in the route | P3 |

## 10. Measurement appendix

Detector: normalized lines (whitespace collapsed, comments removed, imports and trivial
lines dropped), 6-line windows, merged into maximal blocks. Files: 82 changed `.svelte`
script sections, `.ts` and `.py` files.

| Tier | Clusters | Duplicated substantive lines (approximate) |
|---|---:|---|
| Identical | 38 | backend src 292, backend tests 198, frontend src 140, frontend tests 184 |
| Literal-parametric (strings/numbers abstracted) | 49 | frontend tests 390, backend src 344, backend tests 240, frontend src 150 |
| Structural (identifiers abstracted too) | 42 | frontend src 230, frontend tests 231, backend tests 162, backend src 143 |

Largest clusters are listed under FE-I5, FE-I6, FE-I7, BE-I2, BE-I3, BE-M1 in this
document. These counts are a floor: they exclude duplicated markup, CSS (measured
separately in section 5) and patterns whose lines interleave with differing ones.
