import { test, expect } from '@playwright/test';
import {
	denyUnmockedRequests,
	mockChatStream,
	mockEvidenceApi,
	mockHealth,
	mockHistory,
	mockResearchApi
} from './helpers';
import {
	ASSISTANT_MESSAGE,
	DEFAULT_REPORT_ID,
	documentListResponse,
	experimentListFixture,
	workspaceExperimentReportFixture
} from './fixtures';

test('workspace source-type labels preserve the Lab reference vocabulary and underscore fallback', async ({
	page
}) => {
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID])
		},
		reports: {
			[DEFAULT_REPORT_ID]: { status: 200, body: workspaceExperimentReportFixture() }
		}
	});
	await mockEvidenceApi(page, {
		documents: {
			status: 200,
			body: documentListResponse({
				total: 1500,
				offset: 0,
				limit: 1,
				items: [],
				source_type_counts: {
					pdf: 500,
					reference_csv: 400,
					legacy_type: 300,
					markdown: 200,
					html: 100
				},
				global_source_type_counts: undefined,
				index_metadata: undefined,
				index_identity: undefined
			})
		}
	});

	await page.goto('/');
	await expect(page.locator('.corpus-total')).toContainText('1,500 indexed chunks');
	await expect(page.locator('.corpus-counts dt')).toHaveText([
		'PDF',
		'Lab reference',
		'legacy type',
		'Markdown',
		'HTML'
	]);
	await expect(page.locator('.corpus-counts strong')).toHaveText([
		'500',
		'400',
		'300',
		'200',
		'100'
	]);
});

test('chat source labels preserve Reference CSV and title-case fallback', async ({ page }) => {
	await denyUnmockedRequests(page);
	await mockChatStream(page, {
		frames: [
			{ content: ASSISTANT_MESSAGE, done: false },
			{
				content: '',
				done: true,
				sources: [
					{
						label: 'CSV source',
						source: 'guidelines/table.csv',
						url: 'https://example.org/table.csv',
						source_type: 'reference_csv',
						source_class: 'guideline_pdf'
					},
					{
						label: 'Custom source',
						source: 'notes/custom.txt',
						url: 'https://example.org/custom.txt',
						source_type: 'custom_type',
						source_class: 'custom_class'
					},
					{
						label: 'PDF source',
						source: 'guidelines/lipid.pdf',
						url: 'https://example.org/lipid.pdf',
						source_type: 'pdf',
						source_class: 'index_page'
					},
					{
						label: 'HTML source',
						source: 'pages/guide.html',
						url: 'https://example.org/guide.html',
						source_type: 'html',
						source_class: 'guideline_html'
					}
				],
				pipeline: null
			}
		]
	});
	await mockHistory(page);
	await mockHealth(page);

	await page.goto('/ask');
	await page.locator('.chat-container[data-hydrated="true"]').waitFor();
	await page.locator('textarea').fill('What is LDL cholesterol?');
	await page.getByRole('button', { name: 'Send' }).click();

	const cards = page.locator('.sources-list .source-card');
	await expect(cards).toHaveCount(4);
	await expect(cards.nth(0).locator('.source-type-pill')).toHaveText('Reference CSV');
	await expect(cards.nth(0).locator('.source-class-pill')).toHaveText('Guideline PDF');
	await expect(cards.nth(1).locator('.source-type-pill')).toHaveText('Custom Type');
	await expect(cards.nth(1).locator('.source-class-pill')).toHaveText('Custom Class');
	await expect(cards.nth(2).locator('.source-type-pill')).toHaveText('PDF');
	await expect(cards.nth(2).locator('.source-class-pill')).toHaveText('Index Page');
	await expect(cards.nth(3).locator('.source-type-pill')).toHaveText('HTML');
	await expect(cards.nth(3).locator('.source-class-pill')).toHaveText('Guideline HTML');
});
