import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockEvaluationApi, proxyBrowserApiRequests } from './helpers';
import { qualityEvaluationFixture } from './fixtures';

async function mockEvaluationPage(
	page: Page,
	latest: ReturnType<typeof qualityEvaluationFixture> = qualityEvaluationFixture()
) {
	await denyUnmockedRequests(page);
	await proxyBrowserApiRequests(page);
	await mockEvaluationApi(page, {
		latest: { status: 200, body: latest },
		history: { status: 200, body: { runs: [] } },
		ablation: { status: 200, body: { ablation_runs: [], message: 'No ablation runs yet' } }
	});
}

test.describe('Quality Metrics Dashboard', () => {
	test.setTimeout(60000);

	test.beforeEach(async ({ page }) => {
		await mockEvaluationPage(page);
		await page.goto('/eval');
		await page.waitForSelector('h1', { timeout: 15000 });
		await page.waitForSelector('.step-card, .retrieval-tab', { timeout: 15000 });
	});

	test('displays chunk quality distribution in L3 card', async ({ page }) => {
		// Find L3 card
		const l3Card = page.locator('.step-card').filter({ hasText: 'L3' });
		await expect(l3Card).toBeVisible();

		// Check for quality distribution label (using filter to find specific row)
		const qualityDistRow = l3Card.locator('.metric-row').filter({ hasText: 'Quality Distribution' });
		await expect(qualityDistRow).toBeVisible();

		// Check for quality distribution chart component
		const qualityChart = l3Card.locator('.quality-distribution');
		await expect(qualityChart).toBeVisible();

		// Verify chart has high and medium segments (low may be hidden if 0%)
		await expect(qualityChart.locator('.bar-segment.high')).toBeVisible();
		await expect(qualityChart.locator('.bar-segment.medium')).toBeVisible();

		// Verify low segment exists in DOM (even if hidden with 0% width)
		const lowSegment = qualityChart.locator('.bar-segment.low');
		await expect(lowSegment).toHaveCount(1);

		// Verify labels show counts
		const labels = qualityChart.locator('.label');
		await expect(labels).toHaveCount(3);
	});

	test('displays section integrity and low quality filtered metrics in L3', async ({ page }) => {
		const l3Card = page.locator('.step-card').filter({ hasText: 'L3' });

		// Check for Section Integrity metric
		await expect(l3Card.getByText('Section Integrity')).toBeVisible();

		// Check for Low Quality Filtered metric
		await expect(l3Card.getByText('Low Quality Filtered')).toBeVisible();
	});

	test('displays HTML/Markdown quality metrics in L1 card', async ({ page }) => {
		const l1Card = page.locator('.step-card').filter({ hasText: 'L1' });
		await expect(l1Card).toBeVisible();

		// Check for Content Density
		await expect(l1Card.getByText('Content Density')).toBeVisible();

		// Check for Boilerplate Ratio
		await expect(l1Card.getByText('Boilerplate Ratio')).toBeVisible();

		// Check for Heading Preservation
		await expect(l1Card.getByText('Heading Preservation')).toBeVisible();

		// Check for Table Preservation
		await expect(l1Card.getByText('Table Preservation')).toBeVisible();

		// Check for Page Types
		const pageTypes = l1Card.locator('.page-types');
		await expect(pageTypes).toBeVisible();
	});

	test('displays PDF extraction quality metrics in L2 card', async ({ page }) => {
		const l2Card = page.locator('.step-card').filter({ hasText: 'L2' });
		await expect(l2Card).toBeVisible();

		// Check for Extractor Fallback Rate
		await expect(l2Card.getByText('Extractor Fallback Rate')).toBeVisible();

		// Check for Low Confidence Rate
		await expect(l2Card.getByText('Low Confidence Rate')).toBeVisible();

		// Check for OCR Required Rate
		await expect(l2Card.getByText('OCR Required Rate')).toBeVisible();
	});

	test('displays deduplication & diversity subsection in L6', async ({ page }) => {
		// Click on Retrieval tab to see retrieval metrics
		await page.getByRole('tab', { name: 'Retrieval' }).click();

		// Check for Deduplication & Diversity section
		const dedupSection = page.locator('.section h3').filter({ hasText: 'Deduplication & Diversity' });
		await expect(dedupSection).toBeVisible();

		// Verify deduplication metrics are displayed
		await expect(page.locator('.section').filter({ hasText: 'Dedup Hit Rate' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'Dedup MRR' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'Unique Source Hit' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'Duplicate Source Ratio' })).toBeVisible();
	});

	test('displays high-confidence subset subsection in L6', async ({ page }) => {
		// Click on Retrieval tab to see retrieval metrics
		await page.getByRole('tab', { name: 'Retrieval' }).click();

		// Check for High-Confidence Subset section
		const highConfSection = page.locator('.section h3').filter({ hasText: 'High-Confidence Subset' });
		await expect(highConfSection).toBeVisible();

		// Verify high-confidence metrics are displayed
		await expect(page.locator('.section').filter({ hasText: 'Hit Rate (High Conf)' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'MRR (High Conf)' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'Exact Chunk (High Conf)' })).toBeVisible();
		await expect(page.locator('.section').filter({ hasText: 'Topic False Positive' })).toBeVisible();
	});

	test('displays warning styles for metrics exceeding thresholds', async ({ page }) => {
		const l1Card = page.locator('.step-card').filter({ hasText: 'L1' });

		// Boilerplate ratio fixture is 0.12, above the 0.1 threshold
		const boilerplateRow = l1Card.locator('.metric-row').filter({ hasText: 'Boilerplate Ratio' });
		const boilerplateValue = boilerplateRow.locator('span').last();
		await expect(boilerplateValue).toHaveClass(/\bwarning\b/);
	});

	test('all quality metric cards are responsive and layout correctly', async ({ page }) => {
		// On Ingestion tab, check the step cards grid is visible
		const stepsGrid = page.locator('.steps-grid');
		await expect(stepsGrid).toBeVisible();

		// Click on Retrieval tab and check metrics grid
		await page.getByRole('tab', { name: 'Retrieval' }).click();
		const metricsGrid = page.locator('.retrieval-tab .metrics-grid').first();
		await expect(metricsGrid).toBeVisible();
	});
});

test.describe('Quality Metrics Dashboard below-threshold styles', () => {
	test.beforeEach(async ({ page }) => {
		const latest = qualityEvaluationFixture();
		latest.step_metrics.l1.aggregate.boilerplate_ratio_mean = 0.05;
		await mockEvaluationPage(page, latest);
		await page.goto('/eval');
		await page.waitForSelector('.step-card', { timeout: 15000 });
	});

	test('does not apply warning style below the boilerplate threshold', async ({ page }) => {
		const l1Card = page.locator('.step-card').filter({ hasText: 'L1' });
		const boilerplateRow = l1Card.locator('.metric-row').filter({ hasText: 'Boilerplate Ratio' });
		const boilerplateValue = boilerplateRow.locator('span').last();
		await expect(boilerplateValue).not.toHaveClass(/\bwarning\b/);
	});
});
