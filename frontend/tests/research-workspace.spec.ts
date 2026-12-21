import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockEvidenceApi, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	documentListResponse,
	experimentListFixture,
	globalSourceTypeCounts,
	workspaceExperimentReportFixture
} from './fixtures';

const REPORT_ID = DEFAULT_REPORT_ID;

async function mockWorkspaceApi(page: Page, experimentsStatus = 200) {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: experimentsStatus,
			body:
				experimentsStatus === 200
					? experimentListFixture([REPORT_ID])
					: { detail: 'Missing X-API-Key header' }
		},
		reports: {
			[REPORT_ID]: { status: 200, body: workspaceExperimentReportFixture() }
		}
	});
	await mockEvidenceApi(page, {
		documents: {
			status: 200,
			body: documentListResponse({
				total: 2473,
				offset: 0,
				limit: 1,
				items: [],
				source_type_counts: globalSourceTypeCounts(),
				global_source_type_counts: undefined,
				index_metadata: undefined,
				index_identity: undefined
			})
		}
	});
}

test('workspace shows archived coverage, corpus units and honest posture', async ({ page }) => {
	await mockWorkspaceApi(page);
	await page.goto('/');

	await expect(
		page.getByRole('heading', { name: 'What changes actually improve this system?' })
	).toBeVisible();
	await expect(page.getByText('Faithfulness mean')).toBeVisible();
	await expect(page.locator('.metric-value')).toHaveText('0.9799');
	await expect(page.locator('.metric-counts')).toContainText('15 measured');
	await expect(page.locator('.metric-counts')).toContainText('42 failed');
	await expect(page.locator('.metric-counts')).toContainText('57 expected');
	await expect(page.locator('.coverage-note')).toContainText('268 of 342');
	await expect(page.locator('.coverage-note')).toContainText('74 failed');

	await expect(page.locator('.corpus-total')).toContainText('2,473 indexed chunks');
	await expect(page.locator('.corpus-counts')).toContainText('PDF');
	await expect(page.locator('.corpus-counts')).toContainText('1,306');
	await expect(page.getByText('counts, not publications')).toBeVisible();

	await expect(page.getByRole('link', { name: /Open Q&A workbench/ })).toHaveAttribute(
		'href',
		'/ask'
	);
	await expect(page.getByRole('link', { name: 'Ask', exact: true })).toHaveAttribute(
		'href',
		'/ask'
	);
	await expect(page.getByRole('link', { name: 'Evaluations', exact: true })).toHaveAttribute(
		'href',
		'/research/evaluations'
	);
	await expect(page.getByRole('link', { name: 'Features', exact: true })).toHaveAttribute(
		'href',
		'/research/features'
	);
	await expect(page.getByRole('button', { name: /Run benchmark/i })).toHaveCount(0);
});

test('workspace keeps archive and corpus failures independent', async ({ page }) => {
	await mockWorkspaceApi(page, 401);
	await page.goto('/');

	await expect(page.getByRole('heading', { name: 'What changes actually improve this system?' }))
		.toBeVisible();
	await expect(
		page.getByRole('heading', { name: 'Archived report requires operator access' })
	).toBeVisible();
	await expect(page.locator('.corpus-total')).toContainText('2,473 indexed chunks');
});

test('research redirect lands on the workspace', async ({ page }) => {
	await mockWorkspaceApi(page);
	await page.goto('/research');
	await expect(page).toHaveURL(/\/$/);
	await expect(
		page.getByRole('heading', { name: 'What changes actually improve this system?' })
	).toBeVisible();
});

test('mobile menu is labelled and Escape restores focus', async ({ page }) => {
	await mockWorkspaceApi(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/');
	await expect(page.locator('.corpus-total')).toContainText('2,473 indexed chunks');

	const menuButton = page.getByRole('button', { name: 'Menu' });
	await expect(menuButton).toBeVisible();
	await menuButton.click();
	await expect(page.getByRole('navigation', { name: 'Menu' })).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Ask' }))
		.toBeVisible();

	await page.keyboard.press('Escape');
	await expect(page.getByRole('navigation', { name: 'Menu' })).toHaveCount(0);
	await expect(menuButton).toBeFocused();
});
