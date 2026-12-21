# Implementation specification: SoC/DRY consolidation with identical functionality

**Date:** 2026-12-21. **Baseline:** `main` at `75f0128` (PR #3 merge), clean. **Evidence:**
[audit findings](20261221-soc-dry-audit-findings.md) (finding IDs `FE-*`, `BE-*`, `CSS-1`
are used below). **Entry point for a new agent:**
[pickup handoff](20261221-soc-dry-agent-handoff.md).

Nothing in this document is authorization to change code. It is the file-level plan that
`AGENTS.md` requires be approved first.

**Cross-checks:** an optional non-gating advisory from the reviewer and an independent
plan by the planner agent were obtained while this document was drafted. Both agreed with
the phase order and changed it in five places: characterization tests are written per seam
rather than in one large test-only phase; differing literals are explicit required
parameters; code is moved verbatim before it is parameterized; contract fixtures are
generated from the pre-change server and compared as canonical JSON; and the backend
boundary is paired with an import-linter contract scoped to the routers in this change set.
Neither cross-check is an approval.

## 0. The contract

### 0.1 "Identical functionality" means

For every endpoint, page and stream, before and after each commit:

- HTTP method, path, status code, headers and JSON body (same keys, same null/omission
  behavior, same error envelope and detail strings).
- The SSE protocol: frame boundaries, content chunks, the single terminal event, error
  and request-ID formatting, behavior on malformed frames and on EOF without a terminal.
- Rendered user-visible text (labels, counts, dates, notices), URL/query behavior, focus
  and keyboard behavior, and error states.
- Exit codes and output of CLI and scripts, except where a decision in section 9 of the
  findings approves a change.
- Computed styles, for the CSS phase only.

Duplicated copies that differ slightly are **not** unified here. They become one
procedure whose per-call-site parameters reproduce today's output exactly. Unifying
vocabularies or fallback strings is a separate behavior change that needs its own approval.

### 0.2 How "MVC" maps onto this project

No framework is introduced. The existing architecture already has the three roles; the
work is to make code live in the right one.

| Role | Backend (already enforced by import-linter) | Frontend (SvelteKit 5) |
|---|---|---|
| Controller | `src/app/routes/*`: parse and validate input, require auth, call a usecase, translate results and errors into HTTP | The `<script>` of a page or component: Svelte runes state, event handlers, lifecycle, browser APIs (fetch, reader, abort, scroll, clipboard) |
| Model | `src/usecases/*` (orchestration) over `src/evals`, `src/experiments`, `src/ingestion`, `src/infra` (domain and data); `src/app/schemas/*` for typed request/response | `frontend/src/lib/`: `types.ts` (DTOs), `utils/api.ts` (transport), pure procedures (view-models, formatting, reducers, label tables) |
| View | Response models and status codes | Markup plus scoped CSS in `.svelte` files |

Pure procedures must not touch the DOM, `window`, fetch or Svelte runes; state factories
stay in `.svelte.ts` files.

### 0.3 Rules of engagement

1. **Tests first, per seam.** Every step starts by adding the tests listed for it and
   confirming they pass against the unchanged code. No step may begin with a production
   edit.
2. **One seam, one commit.** Each commit moves or consolidates one procedure family, with
   its tests and its gate run. No drive-by cleanup.
3. **Existing tests pass unchanged**, except for re-pointing an import or a `monkeypatch`
   target that a move necessarily changes; every such edit is listed in the commit
   message. No assertion is weakened, deleted or skipped.
4. **Browser pin before, pure test at extraction.** Logic inside a `.svelte` file can only
   be pinned through rendered output before it moves. Each extraction adds pure tests whose
   expectations are taken from the current implementation, then switches the call sites.
5. **Public names stay stable or are re-exported** from their old location
   (`eval.ts`, `research.ts`, `EvaluationService`, `research_catalog.list_catalog`, and
   the module constants that tests patch).
6. **No new dependencies, no new ignore patterns in import-linter, no changes under
   `data/`, no provider or network calls, no `uv sync` in the shared `.venv`.**
7. **Stop** on any contract-fixture mismatch, any unlisted test edit, a new import
   exemption, or a need that is not described here. Report; do not improvise.
8. **Differing literals are explicit, required parameters.** When copies of a procedure
   differ in a literal (a fallback string, a label table, a digit count), the consolidated
   procedure takes that value as a parameter with no default and every call site passes
   it. No call site may silently inherit another site's value.
9. **Move verbatim, then parameterize.** Where copies differ, the first commit moves one
   copy unchanged and re-points its own call site; the second removes the other copies by
   passing their values. Never merge the two into one edit.
10. **Control flow and clause order are part of the contract.** Stale-token checks, where
    `history.replaceState` is called, the update after each SSE frame, abort-versus-error
    status, error-classification precedence, `credentials: 'include'`, and the order of
    `except` clauses all stay exactly as they are (`InvalidRunDirectoryError` is a
    `ValueError` subclass, so clause order decides between 400 and 500).
11. **Patched constants stay where tests patch them.** Route-module constants such as
    `experiments.EXPERIMENTS_DIR`, `OUTPUTS_DIR` and `evaluation.EVALS_DIR`,
    `LATEST_POINTER` remain the configuration inputs; moved procedures receive them as
    explicit parameters, so no `monkeypatch` target moves. Lower layers (`usecases`,
    `evals`, `experiments`, `infra`) never import `fastapi` or `src.app`.

### 0.4 Gates (run before every commit is proposed)

```sh
bash scripts/check_backend.sh lint
# backend, in an environment that has the evaluation group:
UV_PROJECT_ENVIRONMENT=<scratch> uv run --frozen --group evaluation python -m pytest \
  -m 'not slow and not live_api and not live_openrouter and not e2e_real_apis and not deepeval and not network' -q
cd frontend && bun run check && bun run build && bun run test
```

Expected at baseline: lint pass; backend 2,362 passed / 10 skipped; Playwright 108 passed /
9 skipped. Numbers only grow. Do not call `uv sync` in the shared `.venv`.

## 1. Phases at a glance

| Phase | Scope | Depends on | Decision gate |
|---|---|---|---|
| P0 | Proof foundation: shared test fixtures, default-deny routing, HTTP contract capture | — | — |
| P1 | Frontend model layer: shared pure procedures in `lib/` | P0 | D1, D2, D6, D7, D8 |
| P2 | Frontend view/controller split of pages and large components | P1 | D3, D4, D5 |
| P3 | Backend presentation layer: thin routes, usecase boundary | P0 | D9, D10, D11, D19 |
| P4 | Backend service internals | P3 | D12, D13, D14 |
| P5 | Shared CSS for the 45 duplicated rules | P2 | D15 |
| P6 | Tooling: demo-env script, CI pins | — | D16, D17 |

P3 depends only on P0, so backend and frontend tracks can proceed in parallel once their
owners do not share files (they share none except `tests/` fixtures and
`docs/20260424-openapi-swagger.yaml`). Each phase below lists its own tests-first step;
there is no separate large test-only phase.

## 2. P0 — Proof foundation (tests and test support only; no production code)

**Goal:** make "identical" mechanically checkable before anything moves.

**P0.1 Frontend test support [FE tests DRY, section 6.1 of findings]**

- `frontend/tests/fixtures/`: stable payload factories for the responses that are copied
  across specs today — experiments list/report/unsupported report, documents page, dataset
  catalog, evaluation latest/history, chat sources, pipeline trace.
- `frontend/tests/helpers.ts`: add `mockEvaluationApi(page, overrides)`,
  `mockResearchApi(page, overrides)`, `mockEvidenceApi(page, overrides)`,
  `mockChatStream(page, { frames, delay?, hold? })`, `sseBody(frames)`,
  `mockHistory(page, { onDelete? })`, and `denyUnmockedRequests(page)` (a `**/*` catch-all
  that aborts non-frontend requests, modeled on `tests/history-comparability.spec.ts:96-108`).
- Install `denyUnmockedRequests(page)` in every browser spec. Where it reveals a request
  that a page makes without a stub, add the stub. **Do not change application code to make
  a test pass.** Leave the opt-in live-backend cases in `pipeline.spec.ts` as they are.
- Replace per-spec copies of the fixtures with the shared factories, one spec per commit.

*Tests first:* the suite must stay at 108 passed / 9 skipped throughout; the helpers
themselves are exercised by every spec that uses them.

**P0.2 Backend HTTP contract capture [advisory Q3]**

- Test support `tests/unit/app/contract_capture.py`:
  `capture(client, requests: list[Request]) -> dict[str, CapturedResponse]`, where a
  captured response is `{"status": int, "json": <canonicalized body>}` (keys sorted; lists
  kept in order) and `compare(current, baseline)` asserts status equality, JSON equality
  and **explicit key presence** for every top-level and nested key of the baseline.
- Scenarios are built only from deterministic temporary artifacts (the same factories the
  existing tests use; never the repository `data/` tree or a live provider). Volatile
  values (`request_id` in error envelopes) are named in the fixture and excluded
  explicitly; nothing else may be excluded.
- Coverage of scenarios: `/research-data/datasets`, `/{id}`, `/{id}/cases` (available,
  summary-only, unknown id, stale revision); `/experiments`, `/{name}/results`,
  `/{name}/config` (present, missing, malformed, oversized, symlinked, invalid name);
  `/evaluation/latest`, `/runs`, `/history`, `/run/{run_dir}`, `/ablation`,
  `/ablation/full`, `/steps/{stage}`, `/steps/{stage}/records`, `/l6/records`,
  `/answer-quality/{run_dir}` (latest, explicit run, missing explicit run, invalid run);
  `/documents`, `/documents/{id}`; `/chat` terminal event shape (already covered, keep).
- Baselines are stored under `tests/fixtures/contracts/http/`. Record mode
  (`QNA_RECORD_CONTRACTS=1`) may be used **only on `75f0128`**; from P1 onward it must
  produce no diff.

*Tests first:* the capture test passes against the unchanged server, and every currently
untested evaluation handler (`/evaluation/run/{run_dir}`, `/steps/{stage}` and `/records`
with `run_dir`, `/l6/records` with `run_dir`, `/ablation/full`, `/answer-quality/{run_dir}`)
gets an explicit route test for latest, explicit, missing-explicit and invalid `run_dir`,
asserting status and detail text as they are today.

**P0.3 Pure characterization of existing lib modules [findings 6.1]**

Add direct tests (imported into a spec, no browser) for what exists today: `format.ts`,
`url.ts` (`getSafeExternalUrl`), `health-score.ts`, `conversation-state.svelte.ts`
(`createChatState` transitions), `export.ts`, the `eval.ts` date/history/label helpers and
`api.ts` request construction (`getApiBaseUrl`, `chatStreamUrl`, `chatFetchRequest`).
Expectations come from the current code.

**Acceptance for P0:** every gate green; zero changes under `src/` or `frontend/src/`;
contract baselines committed; Playwright count increased; no spec without a catch-all.

## 3. P1 — Frontend model layer

Each step: add the pure tests, create the procedure in `lib/`, switch the call sites,
delete the page-local copy. Browser tests added in P0 (or listed here) must stay green
without edits.

### P1.1 Number and date formatting — `lib/utils/format.ts` (exists)

Findings FE-I2, FE-I3, FE-I4, FE-I7, FE-M2.

```ts
export function formatCount(value: number | null | undefined, missing: string): string;
export function boundedPercent(part: number | null | undefined, whole: number | null | undefined): number;
export function formatReportDate(value: string | null | undefined): string;
export function formatScore(score: number): string; // existing; stays the only definition
export function formatMetricValue(value: unknown, options: { digits: number; suffix?: string; missing: string }): string;
```

- `formatCount`: identical body in six copies, three of them named `count`; `missing` is a
  required parameter — `'unavailable'` at `routes/evidence/+page.svelte:36`, `'N/A'` at the
  other five sites.
- `boundedPercent` and `formatReportDate`: identical, two sites each (`en-GB` options,
  empty gives "Date not provided", invalid input echoes the original string).
- `formatScore`: the definition in `format.ts` is the only one kept and
  `DocumentInspector.svelte:21` imports it. `formatPercent` in `format.ts` has no importers
  and is deleted; the `eval.ts` definition is the contract in use and is not touched.
- `formatMetricValue`: takes `digits` and `missing` explicitly (the experiment page renders
  four decimals and an em dash; the shared helper renders one decimal and `N/A`). It
  replaces `fmtNum` in `routes/experiments/+page.svelte:36-38` and the ablation formatting
  (`eval/ablation/+page.svelte:125-135`, `:282-303`) **only after** browser tests pin their
  current rendered strings, zero-latency dashes included.
- `formatMetricValue`: parameterizes `fmtNum` in `routes/experiments/+page.svelte:36-38`
  and the ablation formatting (`eval/ablation/+page.svelte:125-135`, `:282-303`) **only
  after** browser tests pin their current rendered strings.

### P1.2 Labels — `lib/utils/labels.ts` (new)

Findings FE-I8, FE-M1, FE-M7.

```ts
export type LabelTable = Readonly<Record<string, string>>;
export const CHAT_SOURCE_TYPE_LABELS: LabelTable;        // from ask/+page.svelte:423-431
export const WORKSPACE_SOURCE_TYPE_LABELS: LabelTable;   // from routes/+page.svelte:54-64
export function labelOrDefault(value: string, table: LabelTable, fallback: (value: string) => string): string;
export function titleCase(value: string): string;        // ask/+page.svelte:407
export const SOURCE_CLASS_LABELS: LabelTable;            // ask/+page.svelte:433-442
```

- The lookup is one procedure; the **table and the fallback stay per call site** (chat:
  title-case; workspace: underscore to space). This preserves both vocabularies (D1).
- Pipeline step and stage label tables (`FlowNode.svelte:28-36`,
  `PipelineFlowDiagram.svelte:51-60`, `metric-definitions.ts:5-13`) move here **only where
  two tables are identical**; confirm pair by pair before moving anything.

### P1.3 API boundary — `lib/utils/api.ts`

Findings FE-I1, FE-S7. Decisions D7, D8.

```ts
export class ApiError extends Error { readonly status: number | null; readonly detail: unknown; }
export function isUnauthorized(error: unknown): boolean;   // today's regex on the message, unchanged
```

- `apiFetch` throws `ApiError` with the **same message string** it builds today, so every
  existing `error.message` consumer is unaffected. `fetchHealthStatus` and `clearHistory`
  go through the same request core, preserving the DELETE empty-response handling.
- `isUnauthorized` replaces the five regex copies and is exactly that regex applied to the
  message; status-based classification is deliberately not added in this pass.
- Request helpers gain an optional `signal?: AbortSignal` parameter that no caller passes
  yet (D7).

### P1.4 Request sequencing — `lib/utils/client-resource.ts` (new)

```ts
export function createRequestSequence(): { next(): number; isCurrent(token: number): boolean; invalidate(): void };
```

Mechanical replacement for the ad hoc sequence counters in
`research/evaluations`, `research/features`, `research/datasets/[datasetId]` and
`requestGeneration` in `ask/+page.svelte:42`. Pure test: stale tokens are rejected after
`next()` and after `invalidate()`.

### P1.5 Report selection — `lib/utils/report-selection.ts` (new)

Findings FE-I5, FE-I6.

```ts
export function requestedReportFromUrl(search: string): string | null;
export function reportUrl(currentPathAndSearch: string, reportId: string | null): string; // preserves other parameters
export function chooseReport(availableIds: readonly string[], requestedId: string | null, preferredId: string): string | null;
export function createReportSelectionController(deps: {
  list(): Promise<unknown>; detail(id: string): Promise<unknown>; getReports(list: unknown): { id: string }[];
  preferredId: string; project(report: unknown): { supported: boolean; view: unknown };
  classifyError(error: unknown): LoadFailure; messages: ReportMessages;
}): ReportSelectionController;
```

- The three pure functions hold today's identical code. The controller holds the shared
  protocol (load list, prefer requested, else preferred, else first; no default
  substitution when an explicitly requested report is missing; apply only the latest
  response). **Parameters:** loaders, preferred id, projection, and the route-specific
  notice copy/link (`/eval` versus `/experiments`).
- `history.replaceState` and Svelte `$state` binding stay in the pages; the controller is
  plain TypeScript driven through callbacks.
- *Tests first (browser, already present and must stay green unchanged):* explicit
  selection loads that report; missing requested report does not fall back; stale late
  response cannot replace the new selection; unsupported archive keeps raw diagnostics;
  unauthorized archive does not substitute a latest run — for both routes. *Pure:* URL
  parse/sync round trip, selection with and without a requested id.

### P1.6 Chat model — `lib/utils/chat-stream.ts` and `lib/utils/chat-view-model.ts` (new)

Findings FE-S1, FE-D1, FE-M5, FE-M6. Decision D6.

```ts
// chat-stream.ts
export interface ChatStreamState { content: string; sources: ChatSource[] | null; pipeline: PipelineTrace | null; terminal: 'complete' | 'error' | null; malformed: boolean; error: string | null; }
export function initialChatStreamState(): ChatStreamState;
export function reduceChatFrame(state: ChatStreamState, frame: string): ChatStreamState;
export function finishChatStream(state: ChatStreamState): ChatStreamState;
// chat-view-model.ts
export function normalizeChatSource(source: ChatSource | string): RenderableSource;
export function getRenderableSources(sources: readonly (ChatSource | string)[]): RenderableSource[];
export function buildSourceDistribution(sources: readonly RenderableSource[], field: 'sourceType' | 'sourceClass', label: (value: string) => string): DistributionItem[];
export function summarizeTurns(messages: readonly Message[]): TurnSummary[];
export function extractRetrievalConfig(pipeline: PipelineTrace): Record<string, unknown> | null;
export function formatMessageStatus(status: MessageStatus | undefined): string;
export function formatMessageTime(timestamp: number): string;
```

- The reducer is the page's `applyFrames` and EOF handling (`ask/+page.svelte:184-245`)
  moved verbatim. The page keeps the fetch, the reader, `AbortController`, the tick-based
  updates and every DOM effect.
- **Guard (advisory Q5):** pure tests for content frames, a terminal `done` with sources
  and pipeline, a terminal error after content, a malformed frame followed by valid frames,
  EOF without a terminal, and a duplicate terminal; plus a browser disconnect case.
- `classifyStreamOutcome` is deleted with its export; its three existing tests are ported
  to `finishChatStream` with the same expected outcomes (D6).
- `summarizeTurns` replaces both turn counters (`:280-286`, `:321-334`); assistant-only
  numbering and the nearest preceding question (with the "Recorded turn" fallback) are
  preserved.
- *Tests first (browser, add before the move):* stale stream after clear cannot update the
  page; "Ask again" resends; a failed clear keeps the turns; copy success and denial.
  Denial handling itself is a behavior decision (FE-X1) — pin today's behavior, do not fix.

### P1.7 Split `lib/utils/eval.ts` by concern

Finding FE-S2. Metric validation, delta and coverage (lines 15-130) move to
`lib/utils/metrics.ts`; run-date, history labels and selection (133-233) move to
`lib/utils/evaluation-history.ts`; `emptyDrillDownState` (235-251) moves next to the eval
page that uses it. `eval.ts` re-exports everything, so no call site changes. The direct
tests from P0.3 are re-pointed. `primaryMetricKey` moves from `research.ts:17` to
`metric-definitions.ts`, with `research.ts` re-exporting it.

**Acceptance for P1:** all gates green; the detector no longer reports the clusters
FE-I1 to FE-I8; Playwright count increased by the added characterization tests; no page
markup or CSS changed.

## 4. P2 — Frontend view/controller split

Markup and scoped CSS are not touched in this phase (CSS is P5). In every step the page
keeps its state, events and browser APIs; only pure computation and types move.

### P2.1 Feature evidence — `lib/utils/feature-evidence.ts` (new)

Finding FE-S3. `buildFeatureEvidenceModel(report, selectedName?)` returns
`{ rows, selected, primaryMetricLabel, allDegraded }`; the row type is exported from
`lib/types.ts` and used by both the page and `FeatureEvidence.svelte`. Preserve baseline
selection (`query_understanding`, then second, then first), nDCG formatting and delta
semantics, and original report order. The static `capabilities`/`rerankingStudy` data
(`features/+page.svelte:87-123`) moves to a `lib/data/` module: it is content, not state.

### P2.2 Dataset catalog and detail — `lib/utils/research-view-model.ts` (new)

Findings FE-M4 and the dataset items of the research review. Move
`formatCatalogQuantity`, `formatRecordUnit`, `getSortedCountEntries`, `getSplitBarPercent`,
`parseCaseOrdinal`, `getCatalogAvailabilityCopy`, `formatRawReviewStatus`,
`getReviewAuthorityLabel` out of `research/datasets/+page.svelte`,
`research/datasets/[datasetId]/+page.svelte` and `DatasetDetail.svelte`. The singular and
plural behavior at count 0 and 1 stays as it is per call site (D3).

### P2.3 Evidence browser — `lib/utils/evidence.ts` (new)

Findings FE-S6, FE-M5, FE-D2. `parseEvidenceQuery`, `serializeEvidenceQuery`,
`getEvidencePageRange`, `getEvidenceFacetCounts`, `formatEvidenceKind`,
`getEvidenceDisplayName`, `getEvidenceLocation`. Keep the raw-offset URL and the 12-item
mobile page size as they are. Remove `filteredCounts` (D5); no rendered output changes.

### P2.4 Shared load notices

Finding FE-M3. A `ResearchResourceState.svelte` view component renders the five states
(loading, unauthorized, missing, unsupported, error) from props; each page passes its own
copy and link. No state distinction is collapsed. The existing missing, unauthorized and
unsupported browser tests must pass unchanged.

### P2.5 Evaluation, ablation and experiments pages

Findings FE-M2, FE-S4. Route metric formatting through `formatMetricValue` and the shared
delta procedure; the ablation percent delta (`eval/ablation/+page.svelte:131-135`) is
replaced only after a browser test pins the rendered string. Extract the run-selection
mechanics of `eval/+page.svelte:44-70, 105-122, 124-190` into a controller helper only if
they are identical to P1.5's; otherwise leave the page's controller in place.

### P2.6 Pipeline inspector — `lib/utils/pipeline.ts` (new)

Finding FE-S5. `getPipelineStepDetails(step)` and `extractRetrievalConfig(trace)` move out
of `PipelinePanel.svelte:29-40`; the modal focus lifecycle stays in the component (a
shared focus helper is optional and must reuse the pattern already tested by
`pipeline.spec.ts`). Splitting the 364 lines of markup into sub-components is optional and
must not change the dialog's accessible name or focus behavior.

### P2.7 Chat page

The controller is re-pointed to P1.6. Expected result: the `<script>` of
`ask/+page.svelte` no longer contains frame classification, source normalization, turn
counting or label tables. `handleKeydown` copies are not consolidated in this phase: they
handle different keys on different widgets.

### P2.8 Types

Finding FE-S8. Promote only types that are shared (`ConfidenceScore`, `ConfidenceLevel`, the
feature row) into `lib/types.ts`. Leave component-local types local.

**Acceptance for P2:** all gates green; every page script contains only state, events,
lifecycle and calls into `lib/`; no markup or CSS diffs other than the notice component
swap; detector clusters for FE-I5, FE-I6 and the feature row type gone.

## 5. P3 — Backend presentation layer

### P3.1 One authenticated-request guard

Finding BE-I1. `src/app/dependencies.py::require_authenticated_request(request: Request) -> AuthContext`
raises the same `HTTPException(401, "Missing X-API-Key header")`. It replaces the three
copies. It stays an explicit call inside each handler (these routers rely on route-level
checks even when no middleware keys are configured) rather than a FastAPI dependency, so
mounted behavior is unchanged.

### P3.2 One error translation for evaluation artifacts

Finding BE-S5. A single `translate_artifact_error(exc) -> HTTPException` (in
`src/app/dependencies.py` or a small `src/app/routes/_errors.py`) maps
`InvalidRunDirectoryError` to 400 and `FileNotFoundError` to 404 with **the detail text of
each site it replaces**. If the detail strings differ between sites, the text is a
parameter; do not normalize it. Confirm each of the five sites before consolidating.

### P3.3 Experiment artifacts leave the route module

Findings BE-S1, BE-M3. New `src/usecases/experiment_artifacts.py` receives, as-is:
`EXPERIMENTS_DIR`, `OUTPUTS_DIR`, `_MAX_FILE_BYTES`, `_KNOWN_CONFIG_REFS`,
`_REPORT_BY_CONFIG`, `_safe_file`, `_read_bounded`, `_report_schema`, `_report_entry`
(now `read_report`, used by both list and detail — this removes BE-M3), `_find_*`,
`_associated_report_ids`, `_config_entry`, each under its existing name. The route module
keeps `_validate_experiment_name`, the three handlers and status translation.

- The procedures take `experiments_dir`, `outputs_dir` and `max_bytes` as explicit
  parameters and each handler passes the route-module constants. Tests that patch
  `experiments.EXPERIMENTS_DIR` and `OUTPUTS_DIR` (`test_new_routes.py:265-339`) therefore
  need **no edits**. `_EXPERIMENT_NAME_RE` and `_validate_experiment_name` stay in the route.
- The TOCTOU note (BE-X5) is not fixed here; `read_confined_bytes` in P4.1 keeps the same
  check-then-open order unless the owner puts symlink replacement in the threat model.

### P3.4 One route-to-usecase pattern for the read routers

Findings BE-S3, BE-S4. Decision D9. Today `routes/chat.py` and `routes/config.py` call
`src/usecases/*`, while `routes/research.py` imports `src.evals.research_catalog`,
`routes/evaluation.py` imports `src.evals.artifact_service` and `routes/experiments.py`
imports `src.experiments.config`. The target is the pattern the chat and config routes
already follow.

- `src/usecases/research_catalog.py`: `list_datasets()`, `get_dataset(dataset_id)`,
  `get_dataset_cases(dataset_id, *, revision, limit, offset)`. It is deliberately thin; its
  value is the stable application API that makes the contract below true. It re-exports the
  catalog exceptions the route maps, so no status or detail text changes.
- `src/usecases/evaluation.py`: `build_evaluation_service(*, evals_dir, latest_pointer)`
  (today's `_get_evaluation_service`, `evaluation.py:60`) and `evaluate_single` (P3.5).
  The route passes `EVALS_DIR` and `LATEST_POINTER`, which tests patch on the route module.
- `src/app/routes/{research,evaluation,experiments}.py` import the usecases only.
- New import-linter contract, added once all three are true and with no exemptions: source
  modules `src.app.routes.research`, `src.app.routes.evaluation` and
  `src.app.routes.experiments` must not import `src.evals`, `src.experiments`,
  `src.ingestion` or `src.infra`. It is scoped to the routers in this change set;
  `routes/health.py` (which imports `src.rag`) is pre-existing and out of scope.
- Smaller alternative, if the owner prefers the least change: move only the experiment
  artifact logic (P3.3) and the `evaluate-single` orchestration (P3.5), centralize error
  translation (P3.2), and leave the two direct service imports in place without a contract.

### P3.5 `evaluate-single` orchestration

Finding BE-S2. Decision D19. `src/evals/assessment/single_evaluation.py::evaluate_single(*, query, answer, context)`
holds the orchestration now at `evaluation.py:523-594`; the handler keeps request
validation, auth, the lazy-import `ModuleNotFoundError` to 503 mapping and the response
shape. `src/usecases/evaluation.py` exposes it to the route. The integration tests
(`test_app_security.py::test_evaluate_single_*`) stay green unchanged.

### P3.6 Single source for the catalog vocabulary

Finding BE-I2. `src/app/schemas/research.py` imports `CatalogKind`, `RecordUnit`,
`Availability`, `AvailabilityReason` (and the remaining shared Literals) from
`src.evals.research_catalog`. `app` may import `evals`; no runtime change; the OpenAPI
document must not change — assert it with the existing schema test plus a snapshot of the
generated OpenAPI for the research paths.

### P3.7 Typed responses behind the contract fixtures

Finding BE-S6. Decision D11. For `/experiments*`, `/evaluation*` and `/documents*`, add
response models under `src/app/schemas/` and attach them **one endpoint at a time**, each
time requiring the P0.2 fixture to pass with explicit key-presence assertions. Raw archived
payloads stay `dict[str, Any]`. If a fixture mismatch appears, the endpoint keeps its
untyped return and the mismatch is reported.

### P3.8 OpenAPI document

Declare the 400 response for an invalid `run_dir` on the step, record and L6 endpoints in
`docs/20260424-openapi-swagger.yaml`, matching the implemented status and detail. Docs
only.

**Acceptance for P3:** all gates green; contract fixtures identical; `routes/experiments.py`
contains no filesystem, hashing or YAML code; import-linter reports the new contracts
kept and no new ignored imports.

## 6. P4 — Backend service internals

"Functions first": extract inside the existing modules, keeping public names and the
module constants that tests patch. Split into new modules only where a file stays well
above roughly 600 lines after extraction, and then move tests deliberately.

### P4.1 Confined reads — `src/infra/storage/bounded_files.py` (new)

Finding BE-M2. `read_confined_bytes(path, *, root, max_bytes) -> BoundedRead` where
`BoundedRead` is a frozen dataclass `data: bytes | None, problem: Literal['missing', 'outside_root', 'too_large'] | None`; plus `sha256_hex(data) -> str`. Adopt it in
`research_catalog.py:231-259` and in the P3.3 artifact reader, each keeping its own
mapping from `problem` to its outcome. The two uncapped JSON readers
(`artifact_service.py:138-140`, `evals/artifacts.py:86-94`) are **not** changed here: a cap
would be a behavior change and needs its own decision.

### P4.2 Bounded L6 framing

Finding BE-X1. Decision D12. In `artifact_service.py`, read with
`handle.readline(_MAX_JSONL_RECORD_CHARS + 1)` and drain the remainder of an oversized line
in fixed-size chunks without storing it. Observable behavior is unchanged: blank lines are
not counted, every other line increments `total_count`, oversized and undecodable lines
increment `malformed_count` and are skipped, at most `limit` records are returned.
**Guard (advisory Q5):** a test with a multi-megabyte line without a newline asserts the
same counts as today and that memory stays bounded (measure the largest chunk read).

### P4.3 `research_catalog.py` by kind

Findings BE-S7, BE-M4. Extract `summarize_reference_csv`, `summarize_query_fixture`,
`summarize_conversation_fixture`, `summarize_review_dataset`, `summarize_retrieval_index`
from `_build_entry` (349-432), all returning the summary shape built from `_empty_entry`.
Parameterize the query/conversation record validation as
`_fixture_records(data, *, records_key, require_turns)` and replace the two kind
dispatches (383-409, 553-562) with one dispatch table. `load_source_snapshot(source)` owns
the confined read, the digest and the optional parse that are repeated at 256-259, 358-369,
445-449 and 547-562, **per request only** — no cache that could weaken revision freshness.
Public names and the patched constants (`FIXTURE_ROOT`, `REVIEW_ROOT`, `REFERENCE_ROOT`,
`MAX_*`) stay on `research_catalog`.

### P4.4 `artifact_service.py` by responsibility

Findings BE-S8, BE-M5, BE-M8. `EvaluationService` stays the facade with its 25 public
signatures. Extract a `RunArtifactReader` (run resolution and file access, 436-469 and the
reads), pure history-projection helpers (314-399) and an ablation projection (264-300,
475-607), and one `_load_step_stage(run_dir, stage)` shared by `load_step_records` and
`load_step_metrics`. `comparable=False` and the null aggregates are expressed through one
policy function used at 341 and 411. Error types: introduce `ArtifactNotFoundError`,
`InvalidArtifactSelectionError` and `MalformedArtifactError` under `src/core`, deriving
from `AppError`, **while the routes keep their current status mapping**; the catalog's
standalone exceptions become subclasses so `except` clauses in tests keep working.

### P4.5 Document projection

Findings BE-S9, BE-M6. `listing.py::project_document_metadata(metadata) -> dict[str, Any]`
is the single projection for list items and detail; `src/usecases/documents.py` (new)
holds the detail projection and URL sanitization now at `routes/documents.py:76-97`, so the
route keeps only HTTP mapping. The route must not import ingestion directly.

### P4.6 Pydantic-ai client and judge wrappers

Findings BE-M1, BE-I3. A pure `_retry_plan()` returns the per-call attempt and budget
values computed at `pydantic_ai_client.py:228-234` and its four siblings; the five methods
call it and keep their own sync/async loops. The light/heavy judge wrappers in
`deepeval_models.py` share one parameterized constructor. The existing sync/async parity
and stream-ownership tests must pass unchanged.

### P4.7 Effective roles — decision-gated (D13), default: defer

Finding BE-M7. The default is to leave this for its own change after parity tests pin
every value that preflight, the config API and evaluation report today. If the owner
approves it here: `src/config/effective_roles.py::resolve_effective_roles(settings, *, task) -> EffectiveRoleSnapshot`
becomes the single owner of provider, model, endpoint and credential-setting names per
role; `cli/preflight.py`, `deepeval_models.effective_roles`, `usecases/runtime_config.py`
and `pydantic_ai_client.py` consume it and add only their own readiness, retry or transport
details. `test_effective_roles.py`, `test_preflight.py` and `test_effective_config.py` must
pass **with unchanged expectations** before any call site is switched, and the work is
serialized with the existing M10 serving-metadata work.

### P4.8 Judge fallback session — decision-gated (D14)

Finding BE-X3. Default: preserve one fallback session per judge instance and record it as
a known limit.

**Acceptance for P4:** all gates green; contract fixtures identical; public names
unchanged; no new import exemptions.

## 7. P5 — Shared CSS (decision-gated, D15)

Finding CSS-1. Only the 45 rules whose selector **and** declarations are identical in every
component move.

- Create `frontend/src/lib/styles/research.css` with those rules as plain global classes
  under their current names, imported once from `routes/+layout.svelte` (which already
  owns the global tokens and reset). Delete the copies from the component `<style>`
  blocks. A media-qualified rule moves together with its base rule
  (`@media (max-width: 640px) .selection-note`).
- `h1`, `h2`, `dt`, `dd` are element selectors: a global rule reaches every route,
  including `/ask`, `/help` and `/docs/pipeline`. Move an element rule only if its
  declarations are identical on **every** route that renders that element; otherwise keep
  it scoped.
- Scoped selectors carry a generated class and therefore a higher specificity than a
  global class. Where a page overrides a shared rule locally, the override must keep
  winning: check each such page explicitly.
- **Proof:** in P0-style, add a Playwright spec that records the computed style of every
  affected element on every route at desktop width and 390px into a JSON baseline, and
  compares after the change. The baseline is recorded on `75f0128`. The 200%-zoom and
  no-overflow tests in `readiness.spec.ts` stay green.
- If any computed style differs and the cause is not a specificity/order issue that can be
  fixed without changing the pre-change appearance, stop and report.

## 8. P6 — Tooling

- **P6.1** `scripts/prepare_demo_env.py` (BE-X1 in the findings is separate; this is
  BE-X4, decision D16): extract `validate_demo_origin(value) -> str` (URL parsing, https
  only, no path unless the owner allows one), `render_demo_env(template, values) -> str`
  and `write_secret_file(path, content, *, overwrite=False)` that creates the file
  exclusively with mode `0o600` (`os.open` with `O_CREAT | O_EXCL`, no symlink targets),
  replaces atomically under `--force`, and never logs contents. Add
  `tests/unit/cli/test_prepare_demo_env.py`; add `scripts/` to coverage measurement only if
  the owner wants the floor to apply there.
- **P6.2** Pin every third-party GitHub Action to a full commit SHA with a version comment
  (`ci.yml`, `deploy-demo.yml`). Keep the absence of path filters.
- **P6.3** Record the serving-role variable inventory (settings, compose, demo env) in
  `docs/configuration.md` as a table; do not generate files or add tooling. Resolve the
  rate-limit difference (30/5 versus 60/12) only as an owner decision.

## 9. Top risks and cheapest guards

| Risk | Where it would show | Cheapest guard |
|---|---|---|
| A differing literal collapses into one default: `formatCount` loses `unavailable`, source labels pick one vocabulary, the experiment page's four decimals and em dash become `N/A`, a zero-latency dash becomes `0` | Counts, labels and tables on every research page | Rule 8 (explicit required parameters) and table-driven pure tests per call site |
| Stream handling changes on malformed frames, terminal errors or EOF, or frames are batched so the page updates at a different moment | Chat page after the reducer extraction | Pure reducer tests for every transition, applied per frame where the page applies them today, plus a browser disconnect case (P1.6) |
| A moved reader or a new response model drops a field or alters a missing/malformed status | Experiments, evaluation, documents, research responses | P0.2 baseline-generated fixtures compared as canonical JSON with explicit key-presence and null assertions |
| Bounded L6 parsing changes counts or blank-line handling | `/evaluation/l6/records` | Giant unterminated-line test asserting today's counts and bounded memory (P4.2) |
| The report loader loses "no fallback for a missing requested report", drops an unrelated query parameter, or discards the wrong stale response | Evaluations and features pages | Existing stale, missing and unsupported browser tests stay green; pure `chooseReport` and URL round-trip tests (P1.5) |
| Error translation reorders `except` clauses and turns a 400 into a 500 or a 404 into a 400 | Evaluation endpoints that take `run_dir` | P0.2 route matrix; one `translate_artifact_error` with the clause order written down (P3.2) |
| A `monkeypatch` target silently stops patching after a move | Tests pass while exercising the wrong code | Rule 11 (constants injected from the route module); verify by temporarily breaking the moved code and seeing the test fail |
| Catalog validation is tightened while query and conversation records are parameterized | `/research-data/datasets` availability and cases | Per-kind malformed-input parity tests; `test_conversation_cases_expose_minimal_stored_turns` unchanged |
| Specificity or cascade change in shared CSS | Any route after P5 | Computed-style baseline per route at two widths |
| A fix rides along with a move (clipboard, malformed config, abort on destroy) | Chat, experiments, loaders | Rule 1 and decision D10: pin, do not fix; defect fixes are separate commits under their own approval |
| Import-linter exemptions added to make a move compile | Architecture | Rule 6: stop and report instead |

## 10. Crosswalk: finding to phase

| Finding | Phase | Finding | Phase |
|---|---|---|---|
| FE-S1 | P1.6, P2.7 | BE-S1, BE-M3 | P3.3 |
| FE-S2 | P1.7 | BE-S2 | P3.5 |
| FE-S3 | P2.1 | BE-S3, BE-S4 | P3.4 |
| FE-S4 | P2.5 | BE-S5 | P3.2 |
| FE-S5 | P2.6 | BE-S6 | P3.7 |
| FE-S6, FE-M5, FE-D2 | P2.3 | BE-S7, BE-M4 | P4.3 |
| FE-S7, FE-I1 | P1.3 | BE-S8, BE-M5, BE-M8 | P4.4 |
| FE-S8 | P2.8 | BE-S9, BE-M6 | P4.5 |
| FE-I2 to FE-I4, FE-I7 | P1.1 | BE-I1 | P3.1 |
| FE-I5, FE-I6 | P1.5 | BE-I2 | P3.6 |
| FE-I8, FE-M1 | P1.2 | BE-I3, BE-M1 | P4.6 |
| FE-M2 | P1.1, P2.5 | BE-M2 | P4.1 |
| FE-M3 | P2.4 | BE-M7 | P4.7 |
| FE-M4 | P2.2 | BE-X1 | P4.2 |
| FE-M6 | P1.6 | BE-X2 | D10 (not fixed here) |
| FE-D1 | P1.6 | BE-X3 | P4.8 |
| FE-X1, FE-X2 | Pinned only (P1.6, P0.1); fixes need approval | BE-X4 | P6.1 |
| CSS-1 | P5 | OPS-1, OPS-2 | P6.2, P6.3 |

## 11. Measures of done

- Every `FE-I*`, `BE-I*` and `BE-I2` cluster is gone from the detector output; the
  `FE-M*`/`BE-M*` families are one procedure each with named parameters.
- All gates green; the backend count is at or above 2,362 passed with only chonkie skips;
  Playwright is at or above its P0 count with no new skips; contract fixtures and the CSS
  baseline are byte-identical to the `75f0128` recordings.
- Import-linter: the existing four contracts plus the new boundary contracts, zero new
  ignored imports.
- Page scripts contain no pure computation; `routes/experiments.py` contains no filesystem,
  hashing or YAML code; line counts are reported per file as a review signal, not a target.
- Mechanical absence checks return only the shared module, or nothing. The functional gates
  are the test suites; these only confirm the copies are gone.

  ```sh
  rg -n "function (isUnauthorized|formatCount|formatReportDate|requestedReportFromUrl|loadReport|percent)\b" frontend/src
  rg -n "classifyStreamOutcome" frontend/src
  rg -n "_require_authenticated_request|hashlib|yaml" src/app/routes
  rg -n "toLocaleString\('en-US'\)" frontend/src # count formatter: search the body pattern, not the name
  rg -n "src\.(evals|experiments|ingestion|infra)" src/app/routes/research.py src/app/routes/evaluation.py src/app/routes/experiments.py
  ```
