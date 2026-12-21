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

test('experiment archive pins four-decimal metrics, zero and missing em dashes', async ({ page }) => {
	const report = experimentMetricsReportFixture();
	(report.baseline.metrics as Record<string, unknown>).zero_metric = 0;

	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID], {
				configs: [experimentConfigSummaryFixture()],
				reports: [
					experimentReportSummary(DEFAULT_REPORT_ID, {
						file: 'outputs/medical_semantic_chunking_exp_report.json',
						report_sha256: 'a'.repeat(64),
						experiment_name: DEFAULT_REPORT_ID,
						timestamp: report.timestamp,
						winner: 'variant1',
						any_target_met: true
					})
				]
			})
		},
		reports: {
			[DEFAULT_REPORT_ID]: { status: 200, body: report }
		},
		configs: {
			medical_semantic_exp: { status: 200, body: experimentConfigDetailFixture() }
		}
	});

	await page.goto('/experiments');
	await page.getByRole('button', { name: /Medical semantic/ }).click();
	await expect(page.getByText('Reported winner (historical)')).toBeVisible();

	const zeroRow = page.getByRole('row', { name: /zero_metric/ });
	await expect(zeroRow.locator('td').nth(1)).toHaveText('0.0000');
	await expect(zeroRow.locator('td').nth(2)).toContainText('—');

	const faithfulness = page.getByRole('row', { name: /faithfulness/ });
	await expect(faithfulness.locator('td').nth(1)).toHaveText('0.9000');
	await expect(faithfulness.locator('td').nth(2)).toContainText('—');

	const latency = page.getByRole('row', { name: /latency_p50_ms/ });
	await expect(latency.locator('td').nth(1)).toHaveText('100.0000');
	await expect(latency.locator('td').nth(2)).toContainText('200.0000');

	const ndcg = page.getByRole('row', { name: /ndcg_at_k/ });
	await expect(ndcg.locator('td').nth(1)).toHaveText('0.5000');
	await expect(ndcg.locator('td').nth(2)).toContainText('0.6000');
});

test('ablation archive pins four decimals, signed deltas and zero-latency em dash', async ({
	page
}) => {
	const fullAblation = {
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
		findings: [],
		optimal_variant: 'fast',
		baseline_variant: 'baseline',
		total_variants: 4
	};

	await denyUnmockedRequests(page);
	await mockEvaluationApi(page, {
		fullAblation: { status: 200, body: fullAblation }
	});

	await page.goto('/eval/ablation');
	await expect(
		page.getByRole('heading', { name: 'Archived ablation study results' })
	).toBeVisible();

	const tiles = page.locator('.summary-grid .metric-tile');
	await expect(tiles).toHaveCount(3);
	await expect(tiles.nth(0).locator('.value')).toHaveText('0.7000');
	await expect(tiles.nth(1).locator('.value')).toHaveText('0.7500');
	await expect(tiles.nth(2).locator('.value')).toHaveText('0.6500');

	const rows = page.locator('.ablation-table tbody tr');
	await expect(rows).toHaveCount(4);

	const baselineCells = rows.nth(0).locator('td');
	await expect(baselineCells.nth(2)).toHaveText('10');
	await expect(baselineCells.nth(3)).toHaveText('0.7000');
	await expect(baselineCells.nth(4)).toHaveText('+0.0%');
	await expect(baselineCells.nth(5)).toHaveText('0.6000');
	await expect(baselineCells.nth(6)).toHaveText('0.5000');
	await expect(baselineCells.nth(7)).toHaveText('0.4000');
	await expect(baselineCells.nth(8)).toHaveText('—');

	const fastCells = rows.nth(1).locator('td');
	await expect(fastCells.nth(2)).toHaveText('—');
	await expect(fastCells.nth(3)).toHaveText('0.7500');
	await expect(fastCells.nth(4)).toHaveText('+5.0%');
	await expect(fastCells.nth(5)).toHaveText('0.6500');
	await expect(fastCells.nth(6)).toHaveText('0.5500');
	await expect(fastCells.nth(7)).toHaveText('0.4500');
	await expect(fastCells.nth(8)).toHaveText('226ms');

	const declinedCells = rows.nth(2).locator('td');
	await expect(declinedCells.nth(2)).toHaveText('—');
	await expect(declinedCells.nth(3)).toHaveText('0.6500');
	await expect(declinedCells.nth(4)).toHaveText('-5.0%');
	await expect(declinedCells.nth(8)).toHaveText('50ms');

	const missingCells = rows.nth(3).locator('td');
	await expect(missingCells.nth(2)).toHaveText('—');
	await expect(missingCells.nth(3)).toHaveText('—');
	await expect(missingCells.nth(4)).toHaveText('');
	await expect(missingCells.nth(5)).toHaveText('—');
	await expect(missingCells.nth(6)).toHaveText('—');
	await expect(missingCells.nth(7)).toHaveText('—');
	await expect(missingCells.nth(8)).toHaveText('—');
});
