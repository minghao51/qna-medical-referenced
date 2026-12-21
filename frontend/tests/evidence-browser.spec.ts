import { test, expect, type Page } from '@playwright/test';
import { denyUnmockedRequests, mockEvidenceApi } from './helpers';
import { documentListResponse, pdfDocumentItem } from './fixtures';

async function mockEvidence(
	page: Page,
	options: Parameters<typeof mockEvidenceApi>[1] = {}
) {
	await denyUnmockedRequests(page);
	return mockEvidenceApi(page, options);
}

test('evidence facets keep global counts while filtering results', async ({ page }) => {
	const requests = await mockEvidence(page);
	await page.goto('/evidence');

	await expect(page.getByRole('heading', { name: 'What is in the frozen index?' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'All (2,473)' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'pdf (1,306)' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'html (597)' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'reference csv (460)' })).toBeVisible();
	await expect(page.locator('.identity-note')).toContainText('recorded source snapshot digest');
	await expect(page.locator('.evidence-table tbody tr')).toHaveCount(2);
	await expect(page.getByText('PDF page 4')).toBeVisible();
	await expect(page.getByText('Not provided')).toBeVisible();
	await expect(
		page.getByRole('link', { name: 'Inspect Lipid guideline, PDF page 4, result 1' })
	).toBeVisible();

	await page.getByRole('button', { name: 'pdf (1,306)' }).click();
	await expect(page).toHaveURL(/source_type=pdf/);
	await expect(page.getByRole('button', { name: 'All (2,473)' })).toBeVisible();
	await expect(page.locator('.result-summary')).toContainText('of 1,306');
	await expect(page.locator('.result-summary')).toContainText('All index 2,473');
	await expect(page.locator('.evidence-table tbody tr')).toHaveCount(1);
	expect(requests.some((query) => query.includes('source_type=pdf'))).toBe(true);

	await page.getByRole('button', { name: 'All (2,473)' }).click();
	await expect(page).toHaveURL(/\/evidence$/);
	await expect(page.locator('.evidence-table tbody tr')).toHaveCount(2);
});

test('browser back restores the previous evidence filter', async ({ page }) => {
	await mockEvidence(page);
	await page.goto('/evidence');
	await page.getByRole('button', { name: 'pdf (1,306)' }).click();
	await expect(page).toHaveURL(/source_type=pdf/);
	await page.goBack();
	await expect(page).toHaveURL(/\/evidence$/);
	await expect(page.locator('.evidence-table tbody tr')).toHaveCount(2);
	await expect(page.getByRole('button', { name: 'All (2,473)' })).toHaveClass(/active/);
});

test('chunk detail shows the indexed excerpt, safe original link and PDF page only', async ({
	page
}) => {
	await mockEvidence(page);
	await page.goto('/evidence/pdf-1');

	await expect(page.getByRole('heading', { name: 'Lipid guideline' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Open original source ↗' })).toHaveAttribute(
		'href',
		'https://example.org/guideline'
	);
	await expect(page.getByText(/indexed chunk excerpt, not the full publication/)).toBeVisible();
	await expect(page.getByText('PDF page 4')).toBeVisible();
	await expect(page.locator('.technical-id')).toContainText('pdf-1');
});

test('non-PDF page=1 is not presented as a print page and unsafe URLs are withheld', async ({
	page
}) => {
	await mockEvidence(page);
	await page.goto('/evidence/html-1');

	await expect(page.getByText('Original link unavailable')).toBeVisible();
	await expect(page.getByText('PDF page')).toHaveCount(0);
	await expect(page.getByText('Not provided', { exact: true })).toBeVisible();
});

test('missing chunk is not reconstructed from source or page', async ({ page }) => {
	await mockEvidence(page);
	await page.goto('/evidence/missing-id');

	await expect(page.getByRole('heading', { name: 'Chunk not found' })).toBeVisible();
	await expect(page.getByText(/exact chunk ID/)).toBeVisible();
});

test('old backend without global facets does not fabricate an All total', async ({ page }) => {
	await mockEvidence(page, {
		documents: {
			status: 200,
			body: documentListResponse({
				total: 1306,
				offset: 0,
				limit: 50,
				items: [pdfDocumentItem()],
				source_type_counts: { pdf: 1306 },
				global_source_type_counts: undefined,
				index_metadata: {},
				index_identity: undefined
			})
		}
	});
	await page.goto('/evidence?source_type=pdf');

	await expect(page.getByText(/Unfiltered source-type counts are unavailable/)).toBeVisible();
	await expect(page.getByRole('button', { name: /All \(/ })).toHaveCount(0);
	await expect(page.locator('.result-summary')).toContainText('of 1,306');
});

test('documents alias redirects to evidence preserving safe filters', async ({ page }) => {
	await mockEvidence(page);
	await page.goto('/documents?source_type=pdf&offset=50');

	await expect(page).toHaveURL(/\/evidence\?source_type=pdf&offset=50/);
	await expect(page.getByRole('button', { name: 'pdf (1,306)' })).toHaveClass(/active/);
});
