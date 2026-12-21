import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockEvidenceApi, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	experimentListFixture,
	experimentReportFixture,
	featureExperimentReportFixture
} from './fixtures';

async function mockFeatures(page: Page, options: { list?: unknown; report?: unknown } = {}) {
	await denyUnmockedRequests(page);
	return mockResearchApi(page, {
		experiments: options.list ?? {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID])
		},
		reports: {
			[DEFAULT_REPORT_ID]: options.report ?? {
				status: 200,
				body: featureExperimentReportFixture()
			}
		}
	});
}

test('feature error notice keeps the server message and has no fallback link', async ({ page }) => {
	await mockFeatures(page, { list: { status: 500, body: { detail: 'archive exploded' } } });
	await page.goto('/research/features');

	await expect(
		page.getByRole('heading', { name: 'Archived feature report unavailable' })
	).toBeVisible();
	await expect(page.getByText('archive exploded', { exact: true })).toBeVisible();
	await expect(page.locator('.text-link')).toHaveCount(0);
});

test('evaluation error notice keeps the server message and diagnostic link', async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: { status: 200, body: experimentListFixture([DEFAULT_REPORT_ID]) },
		reports: {
			[DEFAULT_REPORT_ID]: { status: 500, body: { detail: 'evaluation exploded' } }
		}
	});
	await page.goto('/research/evaluations');

	await expect(page.getByRole('heading', { name: 'Archived evaluation unavailable' })).toBeVisible();
	await expect(page.getByText('evaluation exploded', { exact: true })).toBeVisible();
	await expect(
		page.getByRole('link', { name: 'Open legacy evaluation diagnostics' })
	).toHaveAttribute('href', '/eval');
});

test('dataset list and detail preserve their unauthorized, missing and error notices', async ({
	page
}) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 401, body: { detail: 'Missing X-API-Key header' } }
	});
	await page.goto('/research/datasets');
	await expect(page.getByRole('heading', { name: 'Research access required' })).toBeVisible();
	await expect(
		page.getByText(
			'The dataset catalog needs the authenticated private-lab gateway. It does not fall back to cached or invented counts.'
		)
	).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to Ask' })).toHaveAttribute('href', '/ask');

	await page.unrouteAll();
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 500, body: { detail: 'catalog exploded' } }
	});
	await page.goto('/research/datasets');
	await expect(page.getByRole('heading', { name: 'Dataset catalog unavailable' })).toBeVisible();
	await expect(page.getByText('catalog exploded', { exact: true })).toBeVisible();
	await expect(page.locator('.text-link')).toHaveCount(0);

	await page.unrouteAll();
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 200, body: { datasets: [], overlap: [] } },
		datasets: {
			'boom-id': { status: 500, body: { detail: 'detail exploded' } }
		}
	});
	await page.goto('/research/datasets/boom-id');
	await expect(page.getByRole('heading', { name: 'Dataset unavailable' })).toBeVisible();
	await expect(page.getByText('detail exploded', { exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to the catalog' })).toHaveAttribute(
		'href',
		'/research/datasets'
	);
});

test('dataset detail unauthorized notice keeps its link target', async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 200, body: { datasets: [], overlap: [] } },
		datasets: {
			'private-id': { status: 401, body: { detail: 'Missing X-API-Key header' } }
		}
	});
	await page.goto('/research/datasets/private-id');

	await expect(page.getByRole('heading', { name: 'Research access required' })).toBeVisible();
	await expect(
		page.getByText('The dataset catalog needs the authenticated private-lab gateway.')
	).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to Ask' })).toHaveAttribute('href', '/ask');
});

test('evidence detail error notice and missing notice keep their copy and no links', async ({
	page
}) => {
	await denyUnmockedRequests(page);
	await mockEvidenceApi(page, {
		documentDetails: { 'broken-id': { status: 500, body: { detail: 'chunk exploded' } } }
	});
	await page.goto('/evidence/broken-id');

	await expect(page.getByRole('heading', { name: 'Chunk unavailable' })).toBeVisible();
	await expect(page.getByText('chunk exploded', { exact: true })).toBeVisible();

	await page.goto('/evidence/missing-id');
	await expect(page.getByRole('heading', { name: 'Chunk not found' })).toBeVisible();
	await expect(
		page.getByText(
			'The exact chunk ID is not present in the current index. IDs are not reconstructed from source names or page numbers.'
		)
	).toBeVisible();
});

test('loading state keeps the per-page loading wrapper class and three card skeletons', async ({
	page
}) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 200, body: { datasets: [], overlap: [] }, delayMs: 500 }
	});
	const navigation = page.goto('/research/datasets');
	await expect(page.locator('.loading-panel[aria-busy="true"] .skeleton-card')).toHaveCount(3);
	await navigation;

	await page.unrouteAll();
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		datasets: { 'slow-id': { status: 200, body: {}, delayMs: 500 } }
	});
	const detailNavigation = page.goto('/research/datasets/slow-id');
	await expect(page.locator('[aria-busy="true"] .skeleton-card')).toHaveCount(3);
	await expect(page.locator('.loading-panel')).toHaveCount(0);
	await detailNavigation;
});

test('evaluation report default selection keeps rendering the archive summary', async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: { status: 200, body: experimentListFixture([DEFAULT_REPORT_ID]) },
		reports: { [DEFAULT_REPORT_ID]: { status: 200, body: experimentReportFixture(DEFAULT_REPORT_ID) } }
	});
	await page.goto('/research/evaluations');
	await expect(page.locator('.report-summary h2')).toHaveText(DEFAULT_REPORT_ID);
});
