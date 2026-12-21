import { test, expect } from '@playwright/test';
import {
	denyUnmockedRequests,
	mockChatStream,
	mockHealth,
	mockHistory
} from './helpers';
import { ASSISTANT_MESSAGE, pipelineTrace } from './fixtures';
import {
	extractRetrievalConfig,
	getPipelineDetailList,
	getPipelineDetailValue,
	getPipelineStepDetails
} from '../src/lib/utils/pipeline';
import { calculateConfidence } from '../src/lib/confidenceCalculator';
import type { ConfidenceLevel, ConfidenceScore, PipelineTrace } from '../src/lib/types';

async function sendPipelineMessage(page: import('@playwright/test').Page, pipeline: unknown) {
	await denyUnmockedRequests(page);
	await mockChatStream(page, {
		frames: [
			{ content: ASSISTANT_MESSAGE, done: false },
			{ content: '', done: true, sources: [], pipeline }
		]
	});
	await mockHistory(page);
	await mockHealth(page);
	await page.goto('/ask');
	await page.locator('.chat-container[data-hydrated="true"]').waitFor();
	await page.locator('textarea').fill('What is LDL cholesterol?');
	await page.getByRole('button', { name: 'Send' }).click();
	const assistant = page.locator('.message.assistant').last();
	await expect(assistant).toContainText('LDL cholesterol');
	await expect(assistant.locator('.turn-status')).toHaveText('Complete');
	return assistant;
}

function pipelineWithSteps() {
	const base = pipelineTrace();
	return {
		...base,
		retrieval: {
			...base.retrieval,
			steps: [
				{
					name: 'query_expansion',
					timing_ms: 4,
					skipped: false,
					details: {
						expanded_queries: ['original question', 'expanded one', 'expanded two'],
						hyde_enabled: true,
						queries_count: 3,
						search_mode: 'hybrid',
						mmr_lambda: 0.5
					}
				},
				{ name: 'semantic_search', timing_ms: 9, skipped: true, details: {} },
				{ name: 'keyword_search', timing_ms: 0, skipped: true, details: {} },
				{ name: 'custom_step', timing_ms: 1, skipped: true, details: {} },
				{ name: 'reranking', timing_ms: 2, skipped: false, details: {} }
			]
		}
	};
}

test('pipeline panel pins expanded step detail projection and modal identity', async ({ page }) => {
	const assistant = await sendPipelineMessage(page, pipelineWithSteps());
	await assistant.locator('.pipeline-btn').click();

	const dialog = page.getByRole('dialog', { name: 'Pipeline Details' });
	await expect(dialog).toBeVisible();
	await expect(dialog).toHaveAttribute('aria-labelledby', 'pipeline-panel-title');
	await expect(page.locator('#pipeline-panel-title')).toHaveText('Pipeline Details');

	const stepItem = page.locator('.step-item').filter({ hasText: 'query expansion' });
	await expect(stepItem).toBeVisible();
	await stepItem.click();

	const details = page.locator('.step-details');
	await expect(details).toBeVisible();
	await expect(details.locator('.query-item')).toHaveCount(3);
	await expect(details.locator('.query-item').nth(0)).toContainText('original question');
	await expect(details.locator('.query-item').nth(0)).toContainText('original');
	await expect(details.locator('.query-item').nth(1)).toContainText('expanded one');
	await expect(details.locator('.query-item').nth(2)).toContainText('expanded two');

	const hydeRow = details.locator('.detail-row').filter({ hasText: 'HyDE' });
	await expect(hydeRow.locator('.detail-value')).toHaveText('enabled');
	const queryVariantsRow = details.locator('.detail-row').filter({ hasText: 'Query variants' });
	await expect(queryVariantsRow.locator('.detail-value')).toHaveText('3');
	const searchModeRow = details.locator('.detail-row').filter({ hasText: 'Search mode' });
	await expect(searchModeRow.locator('.detail-value')).toHaveText('hybrid');
	const mmrRow = details.locator('.detail-row').filter({ hasText: 'MMR lambda' });
	await expect(mmrRow.locator('.detail-value')).toHaveText('0.5');
	await expect(details.locator('.raw-details pre')).toContainText('"search_mode": "hybrid"');
});

test('pipeline flow diagram pins step summary strings from recorded details', async ({ page }) => {
	const assistant = await sendPipelineMessage(page, pipelineWithSteps());
	await assistant.locator('.pipeline-btn').click();
	await expect(page.getByRole('dialog', { name: 'Pipeline Details' })).toBeVisible();

	await page.locator('.flow-container .flow-node').first().click();
	const stepNodes = page.locator('.steps-flow .flow-node');
	await expect(stepNodes).toHaveCount(5);
	await expect(stepNodes.nth(0)).toHaveAttribute('title', '3 queries | HyDE enabled');
	await expect(stepNodes.nth(1)).toHaveAttribute('title', 'Always runs');
	await expect(stepNodes.nth(2)).toHaveAttribute('title', 'Disabled (semantic-only mode)');
	await expect(stepNodes.nth(3)).toHaveAttribute('title', 'Skipped');
	await expect(stepNodes.nth(4)).toHaveAttribute('title', 'Completed');
});

test.describe('pipeline.ts pure model', () => {
	test('getPipelineStepDetails maps skipped reasons and retained step details', () => {
		expect(
			getPipelineStepDetails({
				name: 'query_expansion',
				skipped: true,
				details: {}
			})
		).toBe('Always runs');
		expect(
			getPipelineStepDetails({ name: 'semantic_search', skipped: true, details: {} })
		).toBe('Always runs');
		expect(
			getPipelineStepDetails({ name: 'keyword_search', skipped: true, details: {} })
		).toBe('Disabled (semantic-only mode)');
		expect(
			getPipelineStepDetails({ name: 'score_fusion', skipped: true, details: {} })
		).toBe('Disabled (not hybrid mode)');
		expect(
			getPipelineStepDetails({ name: 'reranking', skipped: true, details: {} })
		).toBe('Disabled (diversification off)');
		expect(getPipelineStepDetails({ name: 'unknown', skipped: true, details: {} })).toBe(
			'Skipped'
		);

		expect(getPipelineStepDetails({ name: 'step', skipped: false, details: {} })).toBe(
			'Completed'
		);
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { expanded_queries: ['only'] }
			})
		).toBe('Completed');
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { expanded_queries: ['one', 'two'] }
			})
		).toBe('2 queries');
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { expanded_queries: 'abc' }
			})
		).toBe('3 queries');
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { hyde_enabled: true }
			})
		).toBe('HyDE enabled');
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { hyde_enabled: false }
			})
		).toBe('Completed');
		expect(
			getPipelineStepDetails({
				name: 'step',
				skipped: false,
				details: { expanded_queries: ['one', 'two'], hyde_enabled: true }
			})
		).toBe('2 queries | HyDE enabled');
	});

	test('extractRetrievalConfig returns the first step details with search_mode', () => {
		const base = pipelineTrace() as unknown as PipelineTrace;
		expect(extractRetrievalConfig(base)).toBeNull();
		expect(
			extractRetrievalConfig({
				...base,
				retrieval: { ...base.retrieval, steps: [] }
			} as PipelineTrace)
		).toBeNull();
		const withSteps = {
			...base,
			retrieval: {
				...base.retrieval,
				steps: [
					{ name: 'search', timing_ms: 1, skipped: false, details: { top_k: 5 } },
					{
						name: 'diversify',
						timing_ms: 1,
						skipped: false,
						details: { search_mode: 'hybrid', top_k: 5 }
					},
					{
						name: 'later',
						timing_ms: 1,
						skipped: false,
						details: { search_mode: 'other' }
					}
				]
			}
		} as unknown as PipelineTrace;
		expect(extractRetrievalConfig(withSteps)).toEqual({ search_mode: 'hybrid', top_k: 5 });
	});

	test('detail projection stays pure and preserves string filtering', () => {
		const step = {
			details: {
				mixed: ['first', 2, 'second', null, 'third'],
				notArray: 'value',
				zero: 0,
				nullable: null
			}
		};
		expect(getPipelineDetailList(step, 'mixed')).toEqual(['first', 'second', 'third']);
		expect(getPipelineDetailList(step, 'notArray')).toEqual([]);
		expect(getPipelineDetailList(step, 'missing')).toEqual([]);
		expect(getPipelineDetailList({ details: {} }, 'missing')).toEqual([]);

		expect(getPipelineDetailValue(step, 'notArray')).toBe('value');
		expect(getPipelineDetailValue(step, 'zero')).toBe(0);
		expect(getPipelineDetailValue(step, 'nullable')).toBeNull();
		expect(getPipelineDetailValue(step, 'missing')).toBeUndefined();
	});

	test('confidence types are shared from lib/types and calculation is unchanged', () => {
		const fallback: ConfidenceScore = calculateConfidence(null);
		expect(fallback).toEqual({
			overall: 50,
			level: 'medium',
			breakdown: {
				retrieval: 50,
				sourceQuality: 50,
				contextRelevance: 50,
				generationSuccess: 50
			}
		});
		const level: ConfidenceLevel = fallback.level;
		expect(level).toBe('medium');
		expect(fallback.level).toBe('medium');
		expect(fallback.overall).toBe(50);
	});
});
