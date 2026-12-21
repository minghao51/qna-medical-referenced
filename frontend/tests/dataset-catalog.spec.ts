import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockResearchApi } from './helpers';
import {
	REVISION_A,
	REVISION_B,
	datasetCasePage,
	datasetCatalogEntry,
	datasetCatalogResponse
} from './fixtures';

async function mockCatalogApi(
	page: Page,
	options: {
		detailStatus?: number;
		revisionRefresh?: boolean;
		summaryOnly?: boolean;
	} = {}
) {
	const { detailStatus = 404, revisionRefresh = false } = options;
	let detailCalls = 0;

	await denyUnmockedRequests(page);
	return mockResearchApi(page, {
		catalog: { status: 200, body: datasetCatalogResponse() },
		datasets: {
			'golden-all': () => {
				detailCalls += 1;
				const revision = revisionRefresh && detailCalls > 1 ? REVISION_B : REVISION_A;
				return { status: 200, body: datasetCatalogEntry({ revision_sha256: revision }) };
			},
			'd11-review': {
				status: 200,
				body: datasetCatalogEntry({
					catalog_id: 'd11-review',
					label: 'D11 frozen review set',
					kind: 'review_dataset',
					record_unit: 'case',
					record_count: 8,
					split_counts: { answerable: 7, unanswerable: 1 },
					label_confidence_counts: null,
					raw_review_status_counts: { human_reviewed: 8 },
					review_status_missing_count: 0,
					review_authority: 'manifest_declared_not_authenticated',
					case_projection: 'summary_only'
				})
			},
			'unknown-id': {
				status: detailStatus,
				body: { detail: 'catalog_not_found' }
			}
		},
		cases: {
			'golden-all': (route) => {
				const revision = new URL(route.request().url()).searchParams.get('revision') ?? REVISION_A;
				if (revisionRefresh && revision === REVISION_A) {
					return { status: 409, body: { detail: 'catalog_revision_changed' } };
				}
				return { status: 200, body: datasetCasePage(revision) };
			},
			'd11-review': { status: 409, body: {} }
		}
	});
}

test('catalog lists distinct artifacts, exact overlap and review authority caveats', async ({
	page
}) => {
	await mockCatalogApi(page);
	await page.goto('/research/datasets');

	await expect(page.getByRole('heading', { name: 'What are we actually testing?' })).toBeVisible();
	await expect(page.locator('.catalog-card')).toHaveCount(9);
	await expect(page.locator('.catalog-card').filter({ hasText: 'Golden queries — all' }))
		.toContainText('57 questions');
	await expect(page.locator('.catalog-card').filter({ hasText: 'Golden conversations' }))
		.toContainText('15 conversations · 30 turns');
	await expect(page.locator('.catalog-card').filter({ hasText: 'D11 frozen review set' }))
		.toContainText('8 cases');
	await expect(page.locator('.overlap-card')).toContainText('54 queries overlap exactly');
	await expect(page.locator('.overlap-card')).toContainText('not independent samples');
	await expect(page.locator('.review-card')).toContainText('7 answerable');
	await expect(page.locator('.review-card')).toContainText('1 unanswerable');
	await expect(page.locator('.review-card')).toContainText('not reviewer authentication');
	await expect(page.locator('.catalog-context')).toContainText('Units do not pool');
	await expect(page.locator('.catalog-card').filter({ hasText: 'LabQAR reference ranges' }))
		.toContainText('471 rows');
});

test('dataset detail shows current-file splits, overlap and the real fixture case', async ({
	page
}) => {
	await mockCatalogApi(page);
	await page.goto('/research/datasets/golden-all');

	await expect(page.getByRole('heading', { name: 'Golden queries — all' })).toBeVisible();
	await expect(page.locator('.summary')).toContainText('57');
	await expect(page.locator('.summary')).toContainText('questions');
	await expect(page.locator('.split-list')).toContainText('regression');
	await expect(page.locator('.split-list')).toContainText('17');
	await expect(page.locator('.split-list')).toContainText('test');
	await expect(page.locator('.split-list')).toContainText('23');
	await expect(page.locator('[aria-labelledby="confidence-title"]')).toContainText('43');
	await expect(page.locator('[aria-labelledby="review-title"]')).toContainText(
		'Review status is absent in the raw rows.'
	);
	await expect(page.locator('.overlap')).toContainText('54 queries overlap exactly');

	await expect(page.locator('.expected-panel')).toContainText(
		'What is the LDL-C target for secondary prevention?'
	);
	await expect(page.locator('.expected-panel')).toContainText('lipid_management_guideline');
	await expect(page.locator('.expected-panel')).toContainText('LDL-C · secondary · prevention · 1.8 · mmol');
	await expect(page.locator('.expected-panel')).toContainText('Raw review status: absent in raw row');
	await expect(page.locator('.observed-panel')).toContainText('Per-case results are not available.');
	await expect(page.locator('.binding-note')).toContainText(
		'historical_binding = not_established'
	);
	await expect(page.locator('.binding-note')).toContainText('case_records_unavailable');
	await expect(page.locator('.observed-panel')).toContainText('Not recorded here ≠ test failure');
	await expect(page.getByText('1 of 57')).toBeVisible();

	await page.getByRole('button', { name: 'Next' }).click();
	await expect(page.locator('.expected-panel')).toContainText(
		'What if the patient also has diabetes?'
	);
	await expect(page).toHaveURL(/case=1/);
});

test('case ordinal URL selects the stored case', async ({ page }) => {
	await mockCatalogApi(page);
	await page.goto('/research/datasets/golden-all?case=1');
	await expect(page.locator('.expected-panel')).toContainText(
		'What if the patient also has diabetes?'
	);
});

test('summary-only review entries never request or fake cases', async ({ page }) => {
	const calls = await mockCatalogApi(page);
	await page.goto('/research/datasets/d11-review');

	await expect(page.getByRole('heading', { name: 'D11 frozen review set' })).toBeVisible();
	await expect(page.getByText(/This artifact is summary-only/)).toBeVisible();
	await expect(page.locator('.case-panel')).toHaveCount(0);
	expect(calls.caseCalls()).toBe(0);
});

test('revision change invalidates stale case selection and refreshes explicitly', async ({ page }) => {
	await mockCatalogApi(page, { revisionRefresh: true });
	await page.goto('/research/datasets/golden-all');

	await expect(page.getByRole('heading', { name: 'The source revision changed' })).toBeVisible();
	await expect(page.locator('.state-block')).toContainText('selection has been invalidated');
	await page.getByRole('button', { name: 'Refresh dataset' }).click();
	await expect(page.locator('.expected-panel')).toContainText(
		'What is the LDL-C target for secondary prevention?'
	);
});

test('unknown dataset ID is not treated as a path', async ({ page }) => {
	await mockCatalogApi(page);
	await page.goto('/research/datasets/unknown-id');

	await expect(page.getByRole('heading', { name: 'Dataset not found' })).toBeVisible();
	await expect(page.getByText(/fixed allowlist/)).toBeVisible();
});
