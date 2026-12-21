import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	experimentListFixture,
	featureExperimentReportFixture
} from './fixtures';

const REPORT_ID = DEFAULT_REPORT_ID;

async function mockFeatureApi(page: Page, options: { listStatus?: number } = {}) {
	const { listStatus = 200 } = options;
	const requested: string[] = [];
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: listStatus,
			body:
				listStatus === 200
					? experimentListFixture([REPORT_ID])
					: { detail: 'Missing X-API-Key header' }
		},
		reports: {
			[REPORT_ID]: { status: 200, body: featureExperimentReportFixture() }
		},
		onReportRequest: (reportId) => requested.push(reportId)
	});
	return requested;
}

test('feature evidence separates declared variants, observed deltas and the historical winner', async ({
	page
}) => {
	await mockFeatureApi(page);
	await page.goto('/research/features');

	await expect(page.getByRole('heading', { name: 'A feature flag is not a finding.' })).toBeVisible();
	await expect(page.locator('.feature-table tbody tr')).toHaveCount(4);
	const selectedRow = page.locator('.feature-table tbody tr.selected');
	await expect(selectedRow).toContainText('query_understanding');
	await expect(selectedRow).toContainText('Inspecting');
	await expect(selectedRow).toContainText('0.7009');
	await expect(selectedRow).toContainText('+0.0413');
	await expect(selectedRow).toContainText('+6.3%');

	const medicalRow = page.locator('.feature-table tbody tr').filter({ hasText: 'medical_chunking' });
	await expect(medicalRow).toContainText('0.6596');
	await expect(medicalRow).toContainText('0.0000');

	await expect(page.locator('.delta-headline')).toContainText('+0.0413');
	await expect(page.locator('.delta-headline')).toContainText('+6.3%');
	await expect(page.getByText(/All four variants have degraded answer measurements/)).toBeVisible();
	await expect(page.getByText(/does not certify current eligibility/)).toBeVisible();
	await expect(page.locator('.inspect-card')).toContainText('Effective runtime settings');
	await expect(page.locator('.inspect-card')).toContainText('Unverified');
	await expect(page.locator('.inspect-card')).toContainText('Index binding');

	await expect(page.getByRole('heading', { name: 'Capability map' })).toBeVisible();
	await expect(page.getByText('Cross-encoder reranking')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Separate 54-query reranking study' })).toBeVisible();
	await expect(page.locator('.study-table')).toContainText('0.7205');
	await expect(page.locator('.study-table')).toContainText('485.0 ms');

	await expect(page.getByRole('button', { name: /enable|apply|run benchmark|promote/i })).toHaveCount(0);
	await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
});

test('selecting another variant changes only the inspection state', async ({ page }) => {
	await mockFeatureApi(page);
	await page.goto('/research/features');

	await page.getByRole('button', { name: 'medical_chunking' }).click();
	await expect(page.locator('.feature-table tbody tr.selected')).toContainText('medical_chunking');
	await expect(page.locator('#inspect-title')).toHaveText('medical_chunking');
	await expect(page.locator('.inspect-card')).toContainText('medical_semantic');
	await expect(page.locator('.inspect-card')).toContainText('0.6596');
	await expect(page.locator('.feature-table tbody tr.selected')).toContainText('0.0000');
	await expect(page.getByText('All four variants have degraded answer measurements')).toBeVisible();
});

test('missing feature report does not fall back to the default', async ({ page }) => {
	const requested = await mockFeatureApi(page);
	await page.goto('/research/features?report=missing_report');

	await expect(
		page.getByRole('heading', { name: 'Requested archived report unavailable' })
	).toBeVisible();
	await expect(page.getByText(/missing_report is not an available report/)).toBeVisible();
	expect(requested).toEqual([]);
});

test('unauthorized feature evidence does not substitute a latest report', async ({ page }) => {
	await mockFeatureApi(page, { listStatus: 401 });
	await page.goto('/research/features');

	await expect(page.getByRole('heading', { name: 'Research access required' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to Ask' })).toHaveAttribute('href', '/ask');
});
