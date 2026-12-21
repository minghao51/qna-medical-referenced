import { test, expect } from '@playwright/test';
import {
	denyUnmockedRequests,
	mockEvaluationApi,
	mockEvidenceApi,
	mockResearchApi
} from './helpers';
import {
	REVISION_A,
	datasetCaseFixture,
	datasetCasePage,
	datasetCatalogEntry,
	documentListResponse,
	emptyEvaluationHistoryFixture,
	experimentListFixture,
	minimalDocumentItem
} from './fixtures';

async function mockMinimalApis(page: import('@playwright/test').Page) {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: { status: 200, body: experimentListFixture([]) }
	});
	await mockEvidenceApi(page, {
		documents: {
			status: 200,
			body: documentListResponse({
				total: 1,
				offset: 0,
				limit: 50,
				items: [minimalDocumentItem()],
				source_type_counts: { pdf: 1 },
				global_source_type_counts: { pdf: 1 },
				index_identity: null,
				index_metadata: undefined
			})
		}
	});
}

test('skip link moves focus to the main landmark', async ({ page }) => {
	await mockMinimalApis(page);
	await page.goto('/');
	await page.keyboard.press('Tab');
	const skip = page.getByRole('link', { name: 'Skip to main content' });
	await expect(skip).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.locator('#main-content')).toBeFocused();
});

test('workspace and evidence keep no horizontal overflow at 390px', async ({ page }) => {
	await mockMinimalApis(page);
	await page.setViewportSize({ width: 390, height: 844 });

	for (const path of ['/', '/evidence']) {
		await page.goto(path);
		await page.waitForLoadState('networkidle');
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(1);
	}
});

test('research workspace remains readable at 200% zoom equivalent width', async ({ page }) => {
	await mockMinimalApis(page);
	await page.setViewportSize({ width: 720, height: 900 });
	await page.goto('/');
	await expect(
		page.getByRole('heading', { name: 'What changes actually improve this system?' })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible();
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(1);
});

async function mockTheoreticalRouteApis(page: import('@playwright/test').Page) {
	const revision = REVISION_A;
	const entry = datasetCatalogEntry({
		record_count: 2,
		split_counts: { regression: 1, test: 1 },
		label_confidence_counts: { high: 2 },
		review_status_missing_count: 2
	});
	const firstCase = datasetCaseFixture({ expected_keywords: ['LDL-C'] });
	const healthResponse = {
		status: 'healthy',
		ready: true,
		vector_store: { initialized: true, signature: 'a'.repeat(64) },
		rate_limit: { backend: 'SQLiteRateLimitBackend', window_seconds: 60 },
		runtime: {
			long_runtime_value: JSON.stringify({
				pdf: { chunk_size: 650, strategy: 'recursive' },
				html: { chunk_size: 512, strategy: 'recursive' }
			})
		}
	};

	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		catalog: { status: 200, body: { datasets: [entry], overlap: [] } },
		datasets: {
			'golden-all': { status: 200, body: entry }
		},
		cases: {
			'golden-all': {
				status: 200,
				body: datasetCasePage(revision, {
					total: 2,
					items: [
						firstCase,
						{
							...firstCase,
							locator: { revision_sha256: revision, source_ordinal: 1 },
							question: 'What if the patient also has diabetes?'
						}
					]
				})
			}
		}
	});
	await mockEvaluationApi(page, {
		latest: { status: 404, body: { detail: 'No evaluation runs found' } },
		history: { status: 200, body: emptyEvaluationHistoryFixture() },
		ablation: { status: 404, body: { detail: 'No evaluation runs found' } },
		fullAblation: { status: 404, body: { detail: 'No evaluation runs found' } },
		health: { status: 200, body: healthResponse }
	});
}

test('research and diagnostic routes keep their width at 390px and expose one h1', async ({ page }) => {
	await mockTheoreticalRouteApis(page);
	await page.setViewportSize({ width: 390, height: 844 });

	for (const path of ['/research/datasets/golden-all', '/eval', '/eval/ablation', '/health']) {
		await page.goto(path);
		await page.waitForLoadState('networkidle');
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(1);
		await expect(page.locator('h1'), `${path} h1`).toHaveCount(1);
	}
});
