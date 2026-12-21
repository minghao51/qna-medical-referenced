import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	SECOND_REPORT_ID,
	UNSUPPORTED_REPORT_ID,
	experimentListFixture,
	experimentReportFixture,
	unsupportedExperimentReport
} from './fixtures';

const REPORT_ID = DEFAULT_REPORT_ID;
const SECOND_ID = SECOND_REPORT_ID;
const UNSUPPORTED_ID = UNSUPPORTED_REPORT_ID;

async function mockEvaluationApi(
	page: Page,
	options: { listStatus?: number; defaultDelayMs?: number } = {}
) {
	const { listStatus = 200, defaultDelayMs = 0 } = options;
	const requested: string[] = [];

	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: listStatus,
			body:
				listStatus === 200
					? experimentListFixture([REPORT_ID, SECOND_ID, UNSUPPORTED_ID])
					: { detail: 'Missing X-API-Key header' }
		},
		reports: {
			[REPORT_ID]: { status: 200, body: experimentReportFixture(REPORT_ID), delayMs: defaultDelayMs },
			[SECOND_ID]: {
				status: 200,
				body: experimentReportFixture(SECOND_ID, {
					faithfulnessMean: 0.5,
					faithfulnessMeasured: 10,
					faithfulnessFailed: 47,
					shaChar: 'b'
				})
			},
			[UNSUPPORTED_ID]: { status: 200, body: unsupportedExperimentReport(UNSUPPORTED_ID) }
		},
		onReportRequest: (reportId) => requested.push(reportId)
	});

	return requested;
}

test('archived coverage shows means, denominators and the comparison gate', async ({ page }) => {
	await mockEvaluationApi(page);
	await page.goto('/research/evaluations');

	await expect(
		page.getByRole('heading', { name: 'Read the missing measurements before the means.' })
	).toBeVisible();
	await expect(page.locator('.report-summary h2')).toHaveText(REPORT_ID);
	await expect(page.locator('.summary-value')).toContainText('268 / 342');
	await expect(page.locator('.summary-detail')).toContainText('74 failed');
	await expect(page.locator('.summary-detail')).toContainText('21.6% error rate');
	await expect(page.locator('.summary-copy')).toContainText('not patient cases');

	const rows = page.locator('.coverage-table tbody tr');
	await expect(rows).toHaveCount(6);
	const faithfulnessRow = rows.filter({ hasText: 'Faithfulness' });
	await expect(faithfulnessRow).toContainText('0.9799');
	await expect(faithfulnessRow).toContainText('15 / 57');
	await expect(faithfulnessRow).toContainText('42');
	await expect(faithfulnessRow).toContainText('Partial');
	await expect(rows.filter({ hasText: 'Answer relevancy' })).toContainText('25 / 57');
	await expect(rows.filter({ hasText: 'Answer relevancy' })).toContainText('32');

	await expect(page.getByRole('heading', { name: 'Comparison not verified' })).toBeVisible();
	await expect(page.getByRole('button', { name: /compare/i })).toHaveCount(0);
	await expect(page).toHaveURL(/report=medical_semantic_chunking_exp/);
	await expect(page.getByText('Legacy expectation basis: one slot per declared query.')).toBeVisible();
});

test('explicit report selection loads that report, not the preferred default', async ({ page }) => {
	const requested = await mockEvaluationApi(page);
	await page.goto(`/research/evaluations?report=${SECOND_ID}`);

	await expect(page.locator('.report-summary h2')).toHaveText(SECOND_ID);
	await expect(page.locator('.summary-value')).toContainText('263 / 342');
	const faithfulnessRow = page.locator('.coverage-table tbody tr').filter({ hasText: 'Faithfulness' });
	await expect(faithfulnessRow).toContainText('0.5000');
	await expect(faithfulnessRow).toContainText('10 / 57');
	await expect(faithfulnessRow).toContainText('47');
	expect(requested).toEqual([SECOND_ID]);
});

test('missing requested report does not fall back to the default', async ({ page }) => {
	const requested = await mockEvaluationApi(page);
	await page.goto('/research/evaluations?report=unknown_report');

	await expect(
		page.getByRole('heading', { name: 'Requested archived report unavailable' })
	).toBeVisible();
	await expect(page.getByText(/unknown_report is not an available report/)).toBeVisible();
	await expect(page.getByText('0.9799')).toHaveCount(0);
	expect(requested).toEqual([]);
});

test('unsupported archive keeps raw diagnostics reachable', async ({ page }) => {
	await mockEvaluationApi(page);
	await page.goto(`/research/evaluations?report=${UNSUPPORTED_ID}`);

	await expect(page.getByRole('heading', { name: 'Unsupported archive schema' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Inspect raw diagnostics' })).toHaveAttribute(
		'href',
		'/eval'
	);
});

test('stale late report response cannot replace the new selection', async ({ page }) => {
	await mockEvaluationApi(page, { defaultDelayMs: 600 });
	await page.goto(`/research/evaluations?report=${REPORT_ID}`);
	await expect(page.locator('#report-select')).toBeVisible();

	await page.locator('#report-select').selectOption(SECOND_ID);
	await expect(page.locator('.report-summary h2')).toHaveText(SECOND_ID);
	await page.waitForTimeout(800);
	await expect(page.locator('.report-summary h2')).toHaveText(SECOND_ID);
});

test('unauthorized archive does not substitute a latest run', async ({ page }) => {
	await mockEvaluationApi(page, { listStatus: 401 });
	await page.goto('/research/evaluations');

	await expect(page.getByRole('heading', { name: 'Research access required' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to Ask' })).toHaveAttribute('href', '/ask');
});

test('methodology explains units, coverage, identity and comparison limits', async ({ page }) => {
	await page.goto('/research/methodology');

	await expect(
		page.getByRole('heading', { name: 'How to read these measurements.' })
	).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Slots, queries and cases are different units.' }))
		.toBeVisible();
	await expect(page.getByRole('heading', { name: 'Read coverage before the mean.' })).toBeVisible();
	await expect(page.getByText('comparable=false')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Evaluation coverage →' })).toHaveAttribute(
		'href',
		'/research/evaluations'
	);
});
