import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	denyUnmockedRequests,
	mockEvaluationApi,
	mockEvidenceApi,
	mockHistory,
	mockResearchApi,
	type MockResearchApiOptions
} from './helpers';
import {
	DEFAULT_REPORT_ID,
	REVISION_A,
	SECOND_REPORT_ID,
	datasetCasePage,
	datasetCatalogEntry,
	datasetCatalogResponse,
	evaluationHistoryFixture,
	evaluationLatestFixture,
	experimentConfigDetailFixture,
	experimentConfigSummaryFixture,
	experimentListFixture,
	experimentReportFixture,
	experimentReportSummary,
	featureExperimentReportFixture,
	qualityEvaluationFixture,
	workspaceExperimentReportFixture
} from './fixtures';

const BASELINE_FILE = fileURLToPath(new URL('./fixtures/css-baseline.json', import.meta.url));
const RECORD = process.env.QNA_RECORD_CSS === '1';

const VIEWPORTS = {
	desktop: { width: 1280, height: 900 },
	mobile: { width: 390, height: 844 }
} as const;

interface StyleSnapshot {
	properties: string[];
	elements: Record<string, string[]>;
}

interface RouteSnapshot {
	desktop: StyleSnapshot;
	mobile: StyleSnapshot;
}

type CssBaseline = Record<string, RouteSnapshot>;

const ROUTES = [
	'/',
	'/ask',
	'/docs/pipeline',
	'/eval',
	'/eval/ablation',
	'/evidence',
	'/evidence/pdf-1',
	'/experiments',
	'/health',
	'/help',
	'/research/datasets',
	'/research/datasets/golden-all',
	'/research/evaluations',
	'/research/features',
	'/research/methodology',
	'/settings'
] as const;

const HEALTH_RESPONSE = {
	status: 'healthy',
	ready: true,
	vector_store: {
		initialized: true,
		signature: 'a'.repeat(64),
		config: { collection_name: 'medical_docs' }
	},
	rate_limit: { backend: 'SQLiteRateLimitBackend', window_seconds: 60 },
	runtime: {
		runtime_mode: 'local_demo',
		long_runtime_value: JSON.stringify({
			pdf: { chunk_size: 650, strategy: 'recursive' },
			html: { chunk_size: 512, strategy: 'recursive' }
		})
	}
};

const CONFIG_RESPONSE = {
	retrieval: {
		search_mode: 'rrf_hybrid',
		enable_diversification: true,
		mmr_lambda: 0.75,
		overfetch_multiplier: 4,
		max_chunks_per_source_page: 2,
		max_chunks_per_source: 6,
		top_k: 5,
		enable_hyde: true,
		hyde_max_length: 256,
		enable_hype: true,
		enable_reranking: true,
		reranking_mode: 'cross_encoder',
		enable_medical_expansion: true,
		medical_expansion_provider: 'noop',
		enable_query_understanding: true
	},
	ingestion: {
		structured_chunking_enabled: true,
		page_classification_enabled: true,
		html_extractor_strategy: 'trafilatura',
		pdf_extractor_strategy: 'pymupdf'
	},
	enrichment: { enable_keyword_extraction: true, enable_chunk_summaries: false },
	llm: {
		provider: 'opencode_go',
		model_name: 'qwen3.5-flash',
		embedding_model: 'text-embedding-3-small'
	},
	production_profile: 'demo'
};

const FULL_ABLATION = {
	runs: [
		{
			variant: 'baseline',
			run_dir: 'run-baseline',
			chunks_attempted: 10,
			ndcg_at_k: 0.7,
			mrr: 0.6,
			hit_rate_at_k: 0.5,
			precision_at_k: 0.4,
			latency_p50_ms: 0,
			delta_ndcg: 0
		},
		{
			variant: 'fast',
			run_dir: 'run-fast',
			chunks_attempted: 12,
			ndcg_at_k: 0.75,
			mrr: 0.65,
			hit_rate_at_k: 0.55,
			precision_at_k: 0.45,
			latency_p50_ms: 226,
			delta_ndcg: 0.05
		},
		{
			variant: 'declined',
			run_dir: 'run-declined',
			chunks_attempted: 8,
			ndcg_at_k: 0.65,
			mrr: 0.55,
			hit_rate_at_k: 0.45,
			precision_at_k: 0.35,
			latency_p50_ms: 50,
			delta_ndcg: -0.05
		},
		{
			variant: 'missing',
			run_dir: 'run-missing'
		}
	],
	dimensions: {},
	findings: [
		{ title: 'High finding', detail: 'high detail', impact: 'high' },
		{ title: 'Medium finding', detail: 'medium detail', impact: 'medium' },
		{ title: 'Low finding', detail: 'low detail', impact: 'low' }
	],
	optimal_variant: 'fast',
	baseline_variant: 'baseline',
	total_variants: 4
};

function richEvaluationFixture() {
	const base = evaluationLatestFixture();
	const quality = qualityEvaluationFixture();
	return {
		...base,
		...quality,
		run_dir: base.run_dir,
		summary: {
			...base.summary,
			status: 'ok',
			duration_s: 2,
			failed_thresholds_count: 1,
			l6_answer_quality_metrics: {
				status: 'ok',
				query_count_scored: 24,
				metric_error_rate: 0.04,
				answer_relevancy: { mean: 0.86, count: 24, error_count: 1 },
				faithfulness: { mean: 0.98, count: 24, error_count: 0 },
				factual_accuracy: { mean: 0.99, count: 24, error_count: 0 },
				completeness: { mean: 0.71, count: 24, error_count: 0 },
				clinical_relevance: { mean: 0.97, count: 24, error_count: 0 },
				clarity: { mean: 0.92, count: 24, error_count: 0 }
			}
		},
		retrieval_metrics: quality.retrieval_metrics,
		step_metrics: {
			...quality.step_metrics,
			l4: {
				aggregate: { csv_exists: true, row_count: 471, row_completeness_rate: 0.96 },
				records: [],
				findings: []
			},
			l5: {
				aggregate: {
					ids_count: 180,
					embedding_dim: 1024,
					embedding_dim_consistent: true,
					short_content_rate: 0.08,
					source_distribution: { pdf: 6, html: 2 }
				},
				records: [],
				findings: []
			}
		},
		failed_thresholds: [
			{
				metric: 'faithfulness',
				value: 0.5,
				threshold_op: '<',
				threshold_value: 0.7,
				message: 'Faithfulness below threshold'
			}
		],
		experiment_config: {
			retrieval: {
				search_mode: 'rrf_hybrid',
				enable_diversification: true,
				mmr_lambda: 0.75,
				overfetch_multiplier: 4,
				max_chunks_per_source_page: 2,
				max_chunks_per_source: 6,
				top_k: 5,
				enable_hyde: true,
				hyde_max_length: 256,
				enable_hype: true,
				enable_reranking: true,
				reranking_mode: 'cross_encoder',
				enable_medical_expansion: true,
				medical_expansion_provider: 'noop',
				enable_query_understanding: true
			},
			ingestion: {
				structured_chunking_enabled: true,
				page_classification_enabled: true,
				html_extractor_strategy: 'trafilatura',
				pdf_extractor_strategy: 'pymupdf'
			}
		}
	};
}

function combinedReport(
	reportId = DEFAULT_REPORT_ID,
	faithfulness = { mean: 0.9798534799, measured: 15, failed: 42 },
	shaChar = 'a'
) {
	const base = experimentReportFixture(reportId, {
		faithfulnessMean: faithfulness.mean,
		faithfulnessMeasured: faithfulness.measured,
		faithfulnessFailed: faithfulness.failed,
		shaChar
	});
	return {
		...base,
		primary_metric: 'ndcg@5',
		target_improvement: 0.03,
		any_target_met: true,
		baseline: {
			...base.baseline,
			metrics: {
				...(base.baseline.metrics as Record<string, unknown>),
				ndcg_at_k: 0.5,
				latency_p50_ms: 100,
				zero_metric: 0
			}
		},
		variants: [
			{
				name: 'variant1',
				run_dir: 'variant-run',
				metrics: {
					query_count: 57,
					status: 'ok',
					factual_accuracy: { mean: 0.97, count: 57, error_count: 0 },
					completeness: { mean: 0.75, count: 57, error_count: 0 },
					clinical_relevance: { mean: 0.96, count: 57, error_count: 0 },
					clarity: { mean: 0.92, count: 57, error_count: 0 },
					answer_relevancy: { mean: 0.86, count: 25, error_count: 32 },
					faithfulness: { mean: 0.95, count: 14, error_count: 43 },
					ndcg_at_k: 0.6,
					latency_p50_ms: 200,
					zero_metric: 5
				}
			}
		]
	};
}

function reportSummary(reportId = DEFAULT_REPORT_ID, shaChar = 'a') {
	return experimentReportSummary(reportId, {
		experiment_name: reportId,
		timestamp: '2026-04-18T12:00:00Z',
		config_ref: 'medical_semantic_exp',
		winner: 'variant1',
		any_target_met: true,
		report_sha256: shaChar.repeat(64)
	});
}

function researchOptions(route: string): MockResearchApiOptions {
	const catalog = { status: 200, body: datasetCatalogResponse() };
	const datasets = { 'golden-all': { status: 200, body: datasetCatalogEntry() } };
	const cases = { 'golden-all': { status: 200, body: datasetCasePage(REVISION_A) } };

	if (route === '/research/features') {
		return {
			experiments: {
				status: 200,
				body: experimentListFixture([DEFAULT_REPORT_ID])
			},
			reports: {
				[DEFAULT_REPORT_ID]: { status: 200, body: featureExperimentReportFixture() }
			},
			catalog,
			datasets,
			cases
		};
	}

	if (route === '/research/evaluations') {
		return {
			experiments: {
				status: 200,
				body: experimentListFixture([DEFAULT_REPORT_ID, SECOND_REPORT_ID], {
					reports: [reportSummary(DEFAULT_REPORT_ID), reportSummary(SECOND_REPORT_ID, 'b')]
				})
			},
			reports: {
				[DEFAULT_REPORT_ID]: { status: 200, body: combinedReport() },
				[SECOND_REPORT_ID]: {
					status: 200,
					body: combinedReport(
						SECOND_REPORT_ID,
						{ mean: 0.5, measured: 10, failed: 47 },
						'b'
					)
				}
			},
			catalog,
			datasets,
			cases
		};
	}

	return {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID], {
				configs: [experimentConfigSummaryFixture()],
				reports: [reportSummary(DEFAULT_REPORT_ID)]
			})
		},
		reports: {
			[DEFAULT_REPORT_ID]: {
				status: 200,
				body: route === '/' ? workspaceExperimentReportFixture() : combinedReport()
			}
		},
		configs: {
			medical_semantic_exp: { status: 200, body: experimentConfigDetailFixture() }
		},
		catalog,
		datasets,
		cases
	};
}

async function installRouteMocks(page: Page, route: string): Promise<void> {
	await denyUnmockedRequests(page);
	await mockHistory(page);
	await mockEvaluationApi(page, {
		health: { status: 200, body: HEALTH_RESPONSE },
		latest: { status: 200, body: richEvaluationFixture() },
		history: { status: 200, body: evaluationHistoryFixture() },
		ablation: { status: 200, body: { ablation_runs: [] } },
		fullAblation: { status: 200, body: FULL_ABLATION }
	});
	await page.route(/\/config$/, async (routeHandler) => {
		const request = routeHandler.request();
		if (request.resourceType() !== 'fetch' && request.resourceType() !== 'xhr') {
			await routeHandler.continue();
			return;
		}
		await routeHandler.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(CONFIG_RESPONSE)
		});
	});
	await mockEvidenceApi(page);
	await mockResearchApi(page, researchOptions(route));
}

async function waitForStableDocument(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		const nextFrames = (): Promise<void> =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			});
		await nextFrames();
		const deadline = performance.now() + 5000;
		while (
			document
				.getAnimations()
				.some((animation) => animation.playState === 'running')
		) {
			if (performance.now() > deadline) {
				throw new Error('CSS transitions or animations did not settle before snapshot');
			}
			await new Promise<void>((resolve) => setTimeout(resolve, 25));
		}
		await nextFrames();
	});
	await page.waitForTimeout(50);
}

async function prepareRoute(page: Page, route: string): Promise<void> {
	await waitForStableDocument(page);
	switch (route) {
		case '/':
			await page.locator('.coverage-bar').waitFor();
			await page.locator('.corpus-total').waitFor();
			break;
		case '/ask':
			await page.locator('.chat-container[data-hydrated="true"]').waitFor();
			await page.locator('.welcome').waitFor();
			break;
		case '/docs/pipeline':
			await page.locator('.mermaid-container svg').first().waitFor();
			break;
		case '/eval':
			await page.locator('.run-bar').waitFor();
			await page.getByRole('tab', { name: 'Quality' }).click();
			await page.locator('.quality-tab').waitFor();
			await page.locator('.quality-tab .chart-container canvas').waitFor();
			break;
		case '/eval/ablation':
			await page.locator('.chart-card canvas').waitFor();
			break;
		case '/evidence':
			await page.locator('.evidence-table').waitFor();
			break;
		case '/evidence/pdf-1':
			await page.locator('.technical-id').waitFor();
			break;
		case '/experiments':
			await page.locator('.experiment-btn').first().click();
			await page.locator('.chart-card canvas').waitFor();
			await page.locator('.metrics-table').waitFor();
			break;
		case '/health':
			await page.locator('.status-card').first().waitFor();
			break;
		case '/help':
			await page.locator('.faq-section').first().waitFor();
			break;
		case '/research/datasets':
			await page.locator('.catalog-card').first().waitFor();
			break;
		case '/research/datasets/golden-all':
			await page.locator('.expected-panel').waitFor();
			break;
		case '/research/evaluations':
			await page.locator('.coverage-table').waitFor();
			break;
		case '/research/features':
			await page.locator('.feature-table').waitFor();
			break;
		case '/research/methodology':
			await page.locator('.callout').waitFor();
			break;
		case '/settings':
			await page.locator('.config-card').first().waitFor();
			break;
	}
	await waitForStableDocument(page);
}

async function collectSnapshot(
	page: Page,
	extraProperties: readonly string[] = []
): Promise<StyleSnapshot> {
	return await page.evaluate((extras) => {
		const propSet = new Set<string>();
		const walkRules = (rules: CSSRuleList): void => {
			for (const rule of Array.from(rules)) {
				const grouping = rule as CSSGroupingRule & { cssRules?: CSSRuleList };
				if (grouping.cssRules) walkRules(grouping.cssRules);
				const style = (rule as CSSStyleRule).style;
				if (style) {
					for (let index = 0; index < style.length; index += 1) {
						const name = style.item(index);
						if (name) propSet.add(name);
					}
				}
			}
		};
		for (const sheet of Array.from(document.styleSheets)) {
			try {
				walkRules(sheet.cssRules);
			} catch {
				// An inaccessible stylesheet contributes no declared properties.
			}
		}
		const fallback = [
			'display', 'position', 'color', 'background-color', 'background-image',
			'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
			'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
			'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
			'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
			'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
			'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
			'border-radius', 'width', 'height', 'flex-direction', 'flex-wrap', 'align-items',
			'justify-content', 'gap', 'grid-template-columns', 'text-transform',
			'text-decoration-line', 'text-underline-offset', 'overflow-x', 'overflow'
		];
		const properties = Array.from(
			new Set([...(propSet.size > 0 ? Array.from(propSet) : fallback), ...extras])
		).sort();

		const keyFor = (element: Element): string => {
			const parts: string[] = [];
			let current: Element | null = element;
			while (current && current !== document.body) {
				const parent: Element | null = current.parentElement;
				if (!parent) break;
				let index = 0;
				for (const sibling of Array.from(parent.children)) {
					if (sibling === current) break;
					index += 1;
				}
				parts.unshift(`${current.localName}[${index}]`);
				current = parent;
			}
			return ['body', ...parts].join('/');
		};

		const elements: Record<string, string[]> = {};
		const all: Element[] = [document.body, ...Array.from(document.body.querySelectorAll('*'))];
		for (const element of all) {
			const computed = getComputedStyle(element);
			elements[keyFor(element)] = properties.map((property) =>
				computed.getPropertyValue(property)
			);
		}
		return { properties, elements };
	}, [...extraProperties]);
}

function compareSnapshots(label: string, expected: StyleSnapshot, actual: StyleSnapshot): string[] {
	const diffs: string[] = [];
	const maxDiffs = 40;
	const push = (message: string): void => {
		if (diffs.length < maxDiffs) diffs.push(message);
	};
	const expectedProps = new Set(expected.properties);
	const actualProps = new Set(actual.properties);
	for (const prop of expectedProps) {
		if (!actualProps.has(prop)) push(`${label}: property ${prop} not recorded`);
	}
	for (const prop of actualProps) {
		if (!expectedProps.has(prop)) {
			push(`${label}: unexpected property ${prop} (not in baseline; re-record after review)`);
		}
	}
	const expectedKeys = Object.keys(expected.elements);
	const actualKeys = Object.keys(actual.elements);
	for (const key of expectedKeys) {
		if (!(key in actual.elements)) push(`${label} ${key}: element missing`);
	}
	for (const key of actualKeys) {
		if (!(key in expected.elements)) push(`${label} ${key}: unexpected element`);
	}
	const expectedIndex = new Map(expected.properties.map((prop, index) => [prop, index]));
	const actualIndex = new Map(actual.properties.map((prop, index) => [prop, index]));
	for (const key of expectedKeys) {
		if (!(key in actual.elements)) continue;
		const expectedValues = expected.elements[key];
		const actualValues = actual.elements[key];
		for (const prop of expectedProps) {
			if (!actualProps.has(prop)) continue;
			const expectedValue = expectedValues[expectedIndex.get(prop)!];
			const actualValue = actualValues[actualIndex.get(prop)!];
			if (expectedValue !== actualValue) {
				push(
					`${label} ${key} ${prop}: expected ${JSON.stringify(expectedValue)} got ${JSON.stringify(actualValue)}`
				);
			}
		}
	}
	if (diffs.length >= maxDiffs) {
		diffs.push('... more differences truncated');
	}
	return diffs;
}

function compareRoute(
	route: string,
	expected: RouteSnapshot | undefined,
	actual: RouteSnapshot
): string[] {
	if (!expected) return [`${route}: missing from baseline`];
	return [
		...compareSnapshots(`${route} (desktop)`, expected.desktop, actual.desktop),
		...compareSnapshots(`${route} (mobile)`, expected.mobile, actual.mobile)
	];
}

function serializeSnapshot(snapshot: StyleSnapshot, indent: string): string {
	const entries = Object.entries(snapshot.elements).map(
		([key, values]) => `${indent}      ${JSON.stringify(key)}: ${JSON.stringify(values)}`
	);
	return [
		'{',
		`${indent}  "properties": ${JSON.stringify(snapshot.properties)},`,
		`${indent}  "elements": {`,
		entries.join(',\n'),
		`${indent}  }`,
		`${indent}}`
	].join('\n');
}

function serializeBaseline(baseline: CssBaseline): string {
	const routes = Object.keys(baseline).sort();
	const blocks = routes.map((route) => {
		const snapshot = baseline[route];
		return [
			`  ${JSON.stringify(route)}: {`,
			`    "desktop": ${serializeSnapshot(snapshot.desktop, '    ')},`,
			`    "mobile": ${serializeSnapshot(snapshot.mobile, '    ')}`,
			`  }`
		].join('\n');
	});
	return `{\n${blocks.join(',\n')}\n}\n`;
}

const recorded: CssBaseline = {};
const baseline: CssBaseline | null = RECORD
	? null
	: (JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) as CssBaseline);

test.afterAll(() => {
	if (!RECORD) return;
	fs.writeFileSync(BASELINE_FILE, serializeBaseline(recorded));
});

for (const route of ROUTES) {
	test(`computed styles match baseline for ${route}`, async ({ page }) => {
		await installRouteMocks(page, route);
		const expectedRoute = RECORD ? undefined : baseline?.[route];
		await page.setViewportSize(VIEWPORTS.desktop);
		await page.goto(route, { waitUntil: 'domcontentloaded' });
		await page.waitForLoadState('networkidle');
		await prepareRoute(page, route);
		const desktop = await collectSnapshot(page, expectedRoute?.desktop.properties ?? []);

		await page.setViewportSize(VIEWPORTS.mobile);
		await waitForStableDocument(page);
		const mobile = await collectSnapshot(page, expectedRoute?.mobile.properties ?? []);

		const actual: RouteSnapshot = { desktop, mobile };
		if (RECORD) {
			recorded[route] = actual;
			return;
		}
		const diffs = compareRoute(route, expectedRoute, actual);
		expect(diffs, diffs.join('\n')).toEqual([]);
	});
}
