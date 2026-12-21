import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockEvaluationApi as mockEvaluationRoutes } from './helpers';
import { evaluationHistoryFixture, evaluationLatestFixture } from './fixtures';

const latestFixture = evaluationLatestFixture();
const historyFixture = evaluationHistoryFixture();

async function mockEvaluationApi(
	page: Page,
	history = historyFixture,
	onRunRequest?: () => void,
	selectedRunPayload: unknown = {
		...latestFixture,
		run_dir: '20261016T100000Z_unsupported'
	}
) {
	await denyUnmockedRequests(page);
	await mockEvaluationRoutes(page, {
		history: { status: 200, body: history },
		run: { status: 200, body: selectedRunPayload },
		onRunRequest
	});
}

async function openTrending(
	page: Page,
	history = historyFixture,
	onRunRequest?: () => void,
	selectedRunPayload?: unknown
) {
	await mockEvaluationApi(page, history, onRunRequest, selectedRunPayload);
	await page.goto('/eval');
	await page.getByRole('heading', { name: 'Pipeline quality assessment' }).waitFor();
	// The heading is server-rendered; wait for client-side data loading to finish before interacting.
	await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
	await page.getByRole('tab', { name: 'Trending' }).click();
	await expect(
		page.getByText('Historical runs are not comparable.', { exact: false })
	).toBeVisible();
}

test('explicit run outside the history page loads directly and is not replaced by latest', async ({
	page
}) => {
	const outsideRun = {
		...latestFixture,
		run_dir: '20260101T000000Z_outside',
		summary: { ...latestFixture.summary, duration_s: 9 }
	};
	await mockEvaluationApi(page, historyFixture, undefined, outsideRun);
	// Registered after the helper so this delayed latest response is the one used.
	await page.route(/\/evaluation\/latest$/, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(latestFixture)
		});
	});

	await page.goto('/eval?run=local:20260101T000000Z_outside');
	await expect(page.locator('.run-bar-primary')).toContainText('20260101T000000Z_outside');
	await expect(page.locator('.run-bar-meta')).toContainText('Duration 9.00s');
	await page.waitForTimeout(500);
	await expect(page.locator('.run-bar-primary')).toContainText('20260101T000000Z_outside');
	await expect(page.locator('.run-bar-primary')).not.toContainText('latest');
});

test('default eval load requests only the latest run', async ({ page }) => {
	let runRequests = 0;
	await mockEvaluationApi(page, historyFixture, () => (runRequests += 1));
	await page.goto('/eval');
	await expect(page.locator('.run-bar-primary')).toBeVisible();
	await page.waitForTimeout(300);
	expect(runRequests).toBe(0);
});

test('history shows N/A without comparisons and retains diagnostic filtering/selection', async ({
	page
}) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	let selectedRunRequested = false;
	await openTrending(page, historyFixture, () => (selectedRunRequested = true));

	await expect(
		page.locator('.metric-tile').filter({ hasText: 'Avg Hit Rate' }).locator('.value')
	).toHaveText('N/A');
	await expect(
		page.locator('.metric-tile').filter({ hasText: 'Avg MRR' }).locator('.value')
	).toHaveText('N/A');
	await expect(
		page.locator('.metric-tile').filter({ hasText: 'Avg Latency' }).locator('.value')
	).toHaveText('N/A');
	await expect(page.locator('.chart-card')).toHaveCount(0);
	await expect(page.locator('.trend-toolbar select')).toHaveCount(0);

	await page.getByRole('button', { name: /Show 2 runs/ }).click();
	const missingMetricsRun = page.locator('.run-card').filter({ hasText: 'legacy-invalid' });
	await expect(missingMetricsRun).toContainText('Hit N/A');
	await expect(missingMetricsRun).toContainText('MRR N/A');
	await expect(missingMetricsRun).toContainText('p50 N/A');

	await page.getByPlaceholder('Filter by experiment, variant, or hash').fill('unsupported');
	await expect(page.locator('.run-card')).toHaveCount(1);
	const selectedRun = page.locator('.run-card').filter({ hasText: 'unsupported' });
	await selectedRun.click();
	await expect(selectedRun).toHaveClass(/selected/);
	await expect.poll(() => selectedRunRequested).toBe(true);

	await page.getByRole('tab', { name: 'Quality' }).click();
	await expect(page.getByRole('tab', { name: 'Quality' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('#panel-quality')).toBeVisible();
	await page.getByRole('tab', { name: 'Ingestion' }).click();
	await expect(page.getByRole('tab', { name: 'Ingestion' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(page.locator('#panel-ingestion')).toBeVisible();
	await expect.poll(() => pageErrors).toEqual([]);
});

const incompleteSummaryCases: Array<{
	name: string;
	summary: Record<string, unknown>;
	expectedStatus: string;
	expectedDuration: string;
	expectedFailedThresholds: string;
}> = [
	{
		name: 'null summary values',
		summary: { status: null, duration_s: null, failed_thresholds_count: null },
		expectedStatus: 'N/A',
		expectedDuration: 'N/A',
		expectedFailedThresholds: 'N/A'
	},
	{
		name: 'missing summary values',
		summary: { measurement_status: 'incomplete' },
		expectedStatus: 'N/A',
		expectedDuration: 'N/A',
		expectedFailedThresholds: 'N/A'
	},
	{
		name: 'incomplete summary status',
		summary: { status: 'incomplete', duration_s: null, failed_thresholds_count: null },
		expectedStatus: 'INCOMPLETE',
		expectedDuration: 'N/A',
		expectedFailedThresholds: 'N/A'
	},
	{
		name: 'valid zero summary values',
		summary: { status: 'ok', duration_s: 0, failed_thresholds_count: 0 },
		expectedStatus: 'OK',
		expectedDuration: '0.00s',
		expectedFailedThresholds: '0'
	},
	{
		name: 'finite summary values',
		summary: { status: 'failed', duration_s: 1.25, failed_thresholds_count: 3 },
		expectedStatus: 'FAILED',
		expectedDuration: '1.25s',
		expectedFailedThresholds: '3'
	}
];

for (const scenario of incompleteSummaryCases) {
	test(`selecting an incomplete run safely shows ${scenario.name}`, async ({ page }) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (error) => pageErrors.push(error.message));
		const incompleteDetail = {
			run_dir: '20261016T110000Z_legacy-invalid',
			summary: scenario.summary
		};
		await openTrending(page, historyFixture, undefined, incompleteDetail);
		await page.getByRole('button', { name: /Show 2 runs/ }).click();

		const selectedRun = page.locator('.run-card').filter({ hasText: 'legacy-invalid' });
		await selectedRun.click();
		await expect(selectedRun).toHaveClass(/selected/);
		await expect(page.locator('.run-bar-primary')).toContainText('legacy-invalid');
		await expect(page.locator('.status-pill')).toHaveText(scenario.expectedStatus);
		await expect(page.locator('.run-bar-meta')).toContainText(
			`Duration ${scenario.expectedDuration}`
		);
		await expect(page.locator('.run-bar-meta')).toContainText(
			`${scenario.expectedFailedThresholds} failed thresholds`
		);

		await page.getByRole('tab', { name: 'Quality' }).click();
		await expect(page.getByRole('tab', { name: 'Quality' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await expect(page.locator('#panel-quality')).toBeVisible();
		await page.getByRole('tab', { name: 'Ingestion' }).click();
		await expect(page.getByRole('tab', { name: 'Ingestion' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await expect(page.locator('#panel-ingestion')).toBeVisible();
		await expect.poll(() => pageErrors).toEqual([]);
	});
}

test('empty history shows the empty state without producing a chart', async ({ page }) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	const emptyHistory = {
		...historyFixture,
		runs: [] as typeof historyFixture.runs,
		summary: {
			total_runs: 0,
			avg_hit_rate: null,
			avg_mrr: null,
			avg_latency_p50: null,
			avg_duration: null,
			sources: {} as Record<string, number>
		}
	};
	await openTrending(page, emptyHistory);
	await expect(page.getByText('No historical data available')).toBeVisible();
	await expect(page.locator('canvas')).toHaveCount(0);

	await page.getByRole('tab', { name: 'Quality' }).click();
	await expect(page.getByRole('tab', { name: 'Quality' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('#panel-quality')).toBeVisible();
	await page.getByRole('tab', { name: 'Ingestion' }).click();
	await expect(page.getByRole('tab', { name: 'Ingestion' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(page.locator('#panel-ingestion')).toBeVisible();
	await page.getByRole('tab', { name: 'Trending' }).click();
	await expect(page.getByRole('tab', { name: 'Trending' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(page.getByText('No historical data available')).toBeVisible();
	await expect.poll(() => pageErrors).toEqual([]);
});
