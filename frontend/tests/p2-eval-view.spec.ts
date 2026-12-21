import { test, expect } from '@playwright/test';
import { denyUnmockedRequests, mockEvaluationApi, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	experimentConfigDetailFixture,
	experimentConfigSummaryFixture,
	experimentListFixture,
	experimentMetricsReportFixture,
	experimentReportSummary
} from './fixtures';
import {
	buildExperimentChartData,
	collectExperimentMetricKeys,
	countExperimentConfigNames
} from '../src/lib/utils/experiments';
import {
	buildAblationChartData,
	formatAblationDeltaLabel,
	formatAblationLatency,
	getAblationImpactColor,
	getVisibleAblationRuns
} from '../src/lib/utils/ablation';
import type {
	ExperimentConfigSummary,
	ExperimentVariantResult,
	FullAblationResponse
} from '../src/lib/types';

test('experiments page pins duplicate config names, variant plurals and metric table', async ({
	page
}) => {
	const report = experimentMetricsReportFixture();
	const configs = [
		experimentConfigSummaryFixture({
			experiment_id: 'medical_semantic_exp',
			name: 'Medical semantic',
			variant_count: 1
		}),
		experimentConfigSummaryFixture({
			experiment_id: 'second_exp',
			name: 'Medical semantic',
			variant_count: 3
		})
	];
	const reports = [
		experimentReportSummary(DEFAULT_REPORT_ID, {
			config_ref: 'medical_semantic_exp',
			report_id: DEFAULT_REPORT_ID,
			experiment_name: DEFAULT_REPORT_ID,
			availability: 'available',
			timestamp: report.timestamp,
			winner: 'variant1',
			any_target_met: true
		})
	];

	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID], { configs, reports })
		},
		reports: {
			[DEFAULT_REPORT_ID]: { status: 200, body: report }
		},
		configs: {
			medical_semantic_exp: { status: 200, body: experimentConfigDetailFixture() },
			second_exp: { status: 200, body: experimentConfigDetailFixture() }
		}
	});

	await page.goto('/experiments');
	const configButtons = page.locator('.experiment-btn');
	await expect(configButtons).toHaveCount(2);
	await expect(configButtons.nth(0)).toContainText('1 variant');
	await expect(configButtons.nth(0)).not.toContainText('1 variants');
	await expect(configButtons.nth(0)).toContainText('medical_semantic_exp');
	await expect(configButtons.nth(1)).toContainText('3 variants');
	await expect(configButtons.nth(1)).toContainText('second_exp');

	await configButtons.nth(0).click();
	await expect(page.getByText('Reported winner (historical)')).toBeVisible();

	const tiles = page.locator('.summary-grid .metric-tile');
	await expect(tiles).toHaveCount(4);
	await expect(tiles.nth(0).locator('.value')).toHaveText('ndcg@5');
	await expect(tiles.nth(1).locator('.value')).toHaveText('+3%');
	await expect(tiles.nth(2).locator('.value')).toHaveText('variant1');
	await expect(tiles.nth(3).locator('.value')).toHaveText('Met');

	const rows = page.locator('.metrics-table tbody tr');
	await expect(rows).toHaveCount(3);
	const faithfulness = rows.filter({ hasText: 'faithfulness' });
	await expect(faithfulness.locator('td').nth(1)).toHaveText('0.9000');
	await expect(faithfulness.locator('td').nth(2)).toContainText('—');

	const latency = rows.filter({ hasText: 'latency_p50_ms' });
	await expect(latency.locator('td').nth(1)).toHaveText('100.0000');
	await expect(latency.locator('td').nth(2)).toContainText('200.0000');
	await expect(latency.locator('td').nth(2).locator('.delta-tag')).toHaveText(
		'+100.0 ms / +100.0%'
	);

	const ndcg = rows.filter({ hasText: 'ndcg_at_k' });
	await expect(ndcg.locator('td').nth(1)).toHaveText('0.5000');
	await expect(ndcg.locator('td').nth(2)).toContainText('0.6000');
	await expect(ndcg.locator('td').nth(2).locator('.delta-tag')).toHaveText('+0.1000 / +20.0%');
});

test('ablation page pins dimension filtering, finding impact colors and chart rendering', async ({
	page
}) => {
	const baseline = {
		variant: 'baseline',
		run_dir: 'run-baseline',
		chunks_attempted: 10,
		ndcg_at_k: 0.7,
		mrr: 0.6,
		hit_rate_at_k: 0.5,
		precision_at_k: 0.4,
		latency_p50_ms: 0,
		delta_ndcg: 0
	};
	const fast = {
		variant: 'fast',
		run_dir: 'run-fast',
		ndcg_at_k: 0.75,
		mrr: 0.65,
		hit_rate_at_k: 0.55,
		precision_at_k: 0.45,
		latency_p50_ms: 226,
		delta_ndcg: 0.05
	};
	const declined = {
		variant: 'declined',
		run_dir: 'run-declined',
		ndcg_at_k: 0.65,
		mrr: 0.55,
		hit_rate_at_k: 0.45,
		precision_at_k: 0.35,
		latency_p50_ms: 50,
		delta_ndcg: -0.05
	};
	const fullAblation = {
		runs: [baseline, fast, declined],
		dimensions: {
			retrieval: [declined]
		},
		findings: [
			{ title: 'High finding', detail: 'high detail', impact: 'high' },
			{ title: 'Medium finding', detail: 'medium detail', impact: 'medium' },
			{ title: 'Low finding', detail: 'low detail', impact: 'low' },
			{ title: 'Other finding', detail: 'other detail', impact: 'other' }
		],
		optimal_variant: 'fast',
		baseline_variant: 'baseline',
		total_variants: 3
	};

	await denyUnmockedRequests(page);
	await mockEvaluationApi(page, {
		fullAblation: { status: 200, body: fullAblation }
	});

	await page.goto('/eval/ablation');
	await expect(
		page.getByRole('heading', { name: 'Archived ablation study results' })
	).toBeVisible();
	await expect(page.locator('.subtitle')).toContainText('3 variants');

	const impacts = page.locator('.finding-impact');
	await expect(impacts).toHaveCount(4);
	await expect(impacts.nth(0)).toHaveAttribute('style', /rgb\(239, 68, 68\)/);
	await expect(impacts.nth(1)).toHaveAttribute('style', /rgb\(245, 158, 11\)/);
	await expect(impacts.nth(2)).toHaveAttribute('style', /rgb\(107, 114, 128\)/);
	await expect(impacts.nth(3)).toHaveAttribute('style', /rgb\(107, 114, 128\)/);

	await expect(page.locator('.chart-card canvas')).toHaveCount(1);
	const rows = page.locator('.ablation-table tbody tr');
	await expect(rows).toHaveCount(3);

	await page.locator('.dimension-tabs button').filter({ hasText: 'Retrieval' }).click();
	await expect(rows).toHaveCount(1);
	await expect(rows.first()).toContainText('declined');

	await page.locator('.dimension-tabs button').filter({ hasText: 'Combined' }).click();
	await expect(rows).toHaveCount(0);

	await page.locator('.dimension-tabs button').filter({ hasText: 'All Variants' }).click();
	await expect(rows).toHaveCount(3);
});

test.describe('experiments.ts pure model', () => {
	test('counts config names and preserves insertion order', () => {
		const configs = [
			{ name: 'Medical semantic' },
			{ name: 'Other' },
			{ name: 'Medical semantic' },
			{ name: 'Medical semantic' }
		] as ExperimentConfigSummary[];
		expect(countExperimentConfigNames([])).toEqual({});
		const counts = countExperimentConfigNames(configs);
		expect(counts).toEqual({ 'Medical semantic': 3, Other: 1 });
		expect(Object.keys(counts)).toEqual(['Medical semantic', 'Other']);
	});

	test('builds chart data from baseline and variants using metricNumber', () => {
		const baseline = {
			name: 'baseline',
			run_dir: 'baseline',
			metrics: { ndcg_at_k: 0.5, out_of_range: 1.5 }
		} as ExperimentVariantResult;
		const variants = [
			{ name: 'v1', run_dir: 'v1', metrics: { ndcg_at_k: 0.6 } },
			{ name: 'v2', run_dir: 'v2', metrics: { ndcg_at_k: 'bad' } }
		] as ExperimentVariantResult[];

		expect(buildExperimentChartData(baseline, variants, 'ndcg_at_k')).toEqual({
			labels: ['baseline', 'v1', 'v2'],
			datasets: [
				{
					label: 'ndcg_at_k',
					data: [0.5, 0.6, null],
					backgroundColor: '#006b61',
					borderRadius: 6
				}
			]
		});
		expect(buildExperimentChartData(baseline, variants, 'out_of_range')).toEqual({
			labels: ['baseline', 'v1', 'v2'],
			datasets: [
				{
					label: 'out_of_range',
					data: [1.5, null, null],
					backgroundColor: '#006b61',
					borderRadius: 6
				}
			]
		});
		expect(buildExperimentChartData(baseline, variants, 'missing_metric')).toEqual({
			labels: ['baseline', 'v1', 'v2'],
			datasets: [
				{
					label: 'missing_metric',
					data: [null, null, null],
					backgroundColor: '#006b61',
					borderRadius: 6
				}
			]
		});
	});

	test('collects finite numeric metric keys and filters internal prefixes', () => {
		const baseline = {
			name: 'baseline',
			run_dir: 'baseline',
			metrics: {
				zeta: 1,
				by_group: 2,
				retrieval_hit: 3,
				alpha: 'text',
				beta: NaN,
				gamma: true,
				delta: 0
			}
		} as ExperimentVariantResult;
		const variants = [
			{
				name: 'v1',
				run_dir: 'v1',
				metrics: { zeta: 3, epsilon: 4, alpha: 5 }
			}
		] as ExperimentVariantResult[];

		expect(collectExperimentMetricKeys(baseline, variants)).toEqual([
			'alpha',
			'delta',
			'epsilon',
			'zeta'
		]);
		expect(collectExperimentMetricKeys(baseline, [])).toEqual(['delta', 'zeta']);
	});
});

test.describe('ablation.ts pure model', () => {
	const run = (variant: string, ndcg?: number) => ({ variant, run_dir: variant, ndcg_at_k: ndcg });
	const dataset = {
		runs: [run('baseline', 0.7), run('optimal', 0.75), run('other')],
		dimensions: { retrieval: [run('optimal', 0.75)] },
		findings: [],
		optimal_variant: 'optimal',
		baseline_variant: 'baseline',
		total_variants: 3
	} as unknown as FullAblationResponse;

	test('selects all runs or a dimension fallback', () => {
		expect(getVisibleAblationRuns(null, 'all')).toEqual([]);
		expect(getVisibleAblationRuns(null, 'retrieval')).toEqual([]);
		expect(getVisibleAblationRuns(dataset, 'all')).toEqual(dataset.runs);
		expect(getVisibleAblationRuns(dataset, 'retrieval')).toEqual(dataset.dimensions.retrieval);
		expect(getVisibleAblationRuns(dataset, 'combined')).toEqual([]);
	});

	test('builds chart data with optimal and baseline colors and zero fallback', () => {
		expect(buildAblationChartData(dataset.runs, 'optimal', 'baseline')).toEqual({
			labels: ['baseline', 'optimal', 'other'],
			datasets: [
				{
					label: 'NDCG@K',
					data: [0.7, 0.75, 0],
					backgroundColor: ['#6366f1', '#10b981', '#94a3b8'],
					borderRadius: 6
				}
			]
		});
		expect(buildAblationChartData([], 'optimal', 'baseline')).toEqual({
			labels: [],
			datasets: [
				{
					label: 'NDCG@K',
					data: [],
					backgroundColor: [],
					borderRadius: 6
				}
			]
		});
	});

	test('maps finding impact colors', () => {
		expect(getAblationImpactColor('high')).toBe('#ef4444');
		expect(getAblationImpactColor('medium')).toBe('#f59e0b');
		expect(getAblationImpactColor('low')).toBe('#6b7280');
		expect(getAblationImpactColor('unknown')).toBe('#6b7280');
		expect(getAblationImpactColor('')).toBe('#6b7280');
	});

	test('formats signed percent delta labels', () => {
		expect(formatAblationDeltaLabel(undefined)).toBe('');
		expect(formatAblationDeltaLabel(null as unknown as undefined)).toBe('');
		expect(formatAblationDeltaLabel(0)).toBe('+0.0%');
		expect(formatAblationDeltaLabel(0.05)).toBe('+5.0%');
		expect(formatAblationDeltaLabel(-0.05)).toBe('-5.0%');
		expect(formatAblationDeltaLabel(0.00001)).toBe('+0.0%');
		expect(formatAblationDeltaLabel(NaN)).toBe('');
	});

	test('formats latency with integer ms, raw non-integer and em dash fallback', () => {
		expect(formatAblationLatency(undefined)).toBe('—');
		expect(formatAblationLatency(0)).toBe('—');
		expect(formatAblationLatency(NaN)).toBe('—');
		expect(formatAblationLatency(226)).toBe('226ms');
		expect(formatAblationLatency(50)).toBe('50ms');
		expect(formatAblationLatency(12.5)).toBe('12.5ms');
		expect(formatAblationLatency(-5)).toBe('-5ms');
	});
});
