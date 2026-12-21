import { test, expect } from '@playwright/test';
import { denyUnmockedRequests, mockEvaluationApi } from './helpers';
import { emptyEvaluationHistoryFixture } from './fixtures';

test.beforeEach(async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockEvaluationApi(page, {
		latest: {
			status: 404,
			body: { detail: 'No evaluation runs found' }
		},
		history: {
			status: 200,
			body: emptyEvaluationHistoryFixture()
		},
		ablation: {
			status: 404,
			body: { detail: 'No evaluation runs found' }
		},
		health: {
			status: 200,
			body: { status: 'healthy', ready: true }
		}
	});
});

test('evaluation tabs expose arrow-key navigation and one selected tab', async ({ page }) => {
	await page.goto('/eval');
	await page.waitForLoadState('networkidle');
	await page.waitForTimeout(500);
	const ingestion = page.locator('#tab-ingestion');
	await expect(ingestion).toHaveAttribute('aria-selected', 'true');
	await ingestion.focus();
	await page.keyboard.press('ArrowRight');

	const retrieval = page.locator('#tab-retrieval');
	await expect(retrieval).toBeFocused();
	await expect(retrieval).toHaveAttribute('aria-selected', 'true');
	await expect(ingestion).toHaveAttribute('aria-selected', 'false');
	await expect(page.locator('main')).toHaveCount(1);
});
