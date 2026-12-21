import { test, expect } from '@playwright/test';
import { denyUnmockedRequests, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	experimentConfigDetailFixture,
	experimentConfigSummaryFixture,
	experimentListFixture,
	experimentMetricsReportFixture,
	experimentReportSummary
} from './fixtures';

const report = experimentMetricsReportFixture();

test('experiment archive keeps missing metrics absent and separates units', async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID], {
				configs: [experimentConfigSummaryFixture()],
				reports: [
					experimentReportSummary(DEFAULT_REPORT_ID, {
						file: 'outputs/medical_semantic_chunking_exp_report.json',
						report_sha256: 'a'.repeat(64),
						experiment_name: DEFAULT_REPORT_ID,
						timestamp: report.timestamp,
						winner: 'variant1',
						any_target_met: true
					})
				]
			})
		},
		reports: {
			[DEFAULT_REPORT_ID]: { status: 200, body: report }
		},
		configs: {
			medical_semantic_exp: { status: 200, body: experimentConfigDetailFixture() }
		}
	});

	await page.goto('/experiments');
	await page.getByRole('button', { name: /Medical semantic/ }).click();

	await expect(page.getByText('Reported winner (historical)')).toBeVisible();
	await expect(page.getByText('Archived report data.')).toBeVisible();

	const faithfulness = page.getByRole('row', { name: /faithfulness/ });
	await expect(faithfulness).toContainText('0.9000');
	await expect(faithfulness).toContainText('—');

	const latency = page.getByRole('row', { name: /latency_p50_ms/ });
	await expect(latency).toContainText('+100.0 ms / +100.0%');
	await expect(latency).toContainText('200.0000');
});
