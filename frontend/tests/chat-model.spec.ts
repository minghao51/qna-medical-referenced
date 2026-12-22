import { test, expect, type Page } from '@playwright/test';
import {
	finishChatStream,
	initialChatStreamState,
	reduceChatFrame
} from '../src/lib/utils/chat-stream';
import {
	buildSourceDistribution,
	extractRetrievalConfig,
	formatMessageStatus,
	formatMessageTime,
	getRenderableSources,
	hasPipeline,
	normalizeChatSource,
	summarizeTurns
} from '../src/lib/utils/chat-view-model';
import {
	CHAT_SOURCE_TYPE_LABELS,
	SOURCE_CLASS_LABELS,
	labelOrDefault,
	titleCase
} from '../src/lib/utils/labels';
import { denyUnmockedRequests, mockChatStream, mockHealth, mockHistory } from './helpers';
import { ASSISTANT_MESSAGE, chatSources, pipelineChatSources, pipelineTrace } from './fixtures';
import type { ChatSource, Message, MessageStatus, PipelineTrace } from '../src/lib/types';

function reduceFrames(frames: readonly string[], state = initialChatStreamState()) {
	let next = state;
	for (const frame of frames) next = reduceChatFrame(next, frame);
	return next;
}

function finishFrames(frames: readonly string[]) {
	return finishChatStream(reduceFrames(frames));
}

test.describe('chat-stream reducer', () => {
	test('applies content chunks one frame at a time and retains partial content', () => {
		const initial = initialChatStreamState();
		expect(initial).toEqual({
			content: '',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: false,
			error: null
		});

		const first = reduceChatFrame(initial, '{"content":"Hello ","done":false}');
		expect(first).toEqual({
			content: 'Hello ',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: false,
			error: null
		});

		const second = reduceChatFrame(first, '{"content":"world","done":false}');
		expect(second).toEqual({
			content: 'Hello world',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: false,
			error: null
		});
		expect(finishChatStream(second)).toEqual(second);
	});

	test('records sources and pipeline from a terminal done frame', () => {
		const sources = chatSources() as unknown as ChatSource[];
		const pipeline = pipelineTrace() as unknown as PipelineTrace;
		const state = reduceFrames([
			'{"content":"Answer","done":false}',
			JSON.stringify({ content: '', done: true, sources, pipeline })
		]);

		expect(state).toEqual({
			content: 'Answer',
			sources,
			pipeline,
			terminal: 'complete',
			malformed: false,
			error: null
		});
		expect(finishChatStream(state)).toEqual(state);
	});

	test('records terminal error after content with code and request id', () => {
		const state = reduceFrames([
			'{"content":"Partial answer","done":false}',
			'{"done":true,"error":"generation failed","error_code":"chat_failed","request_id":"req-1"}'
		]);

		expect(state).toEqual({
			content: 'Partial answer',
			sources: null,
			pipeline: null,
			terminal: 'error',
			malformed: false,
			error: '[chat_failed] generation failed (request req-1)'
		});
	});

	test('formats terminal error without code or request id', () => {
		const state = finishFrames(['{"done":true,"error":"generation failed"}']);
		expect(state.terminal).toBe('error');
		expect(state.error).toBe('generation failed');
		expect(state.content).toBe('');
	});

	test('tracks malformed frames and still applies valid frames around them', () => {
		let state = reduceChatFrame(initialChatStreamState(), 'not-json');
		expect(state).toEqual({
			content: '',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: true,
			error: null
		});

		state = reduceChatFrame(state, 'null');
		expect(state.malformed).toBe(true);
		expect(state.content).toBe('');

		state = reduceChatFrame(state, '{"content":"recovered","done":false}');
		state = reduceChatFrame(state, '{"content":"","done":true}');
		expect(state).toEqual({
			content: 'recovered',
			sources: null,
			pipeline: null,
			terminal: 'complete',
			malformed: true,
			error: null
		});
		expect(finishChatStream(state)).toEqual(state);
	});

	test('marks EOF without a terminal event as incomplete state', () => {
		const state = finishFrames(['{"content":"Partial answer","done":false}']);
		expect(state).toEqual({
			content: 'Partial answer',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: false,
			error: null
		});
	});

	test('sets malformed retention error only when EOF has no terminal event', () => {
		const incomplete = finishFrames(['not-json', '{"content":"Partial","done":false}']);
		expect(incomplete).toEqual({
			content: 'Partial',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: true,
			error: 'The response stream contained malformed events; partial output is retained.'
		});

		const complete = finishFrames(['not-json', '{"done":true}']);
		expect(complete).toEqual({
			content: '',
			sources: null,
			pipeline: null,
			terminal: 'complete',
			malformed: true,
			error: null
		});
	});

	test('lets a duplicate terminal event overwrite the previous terminal outcome', () => {
		const sources = chatSources() as unknown as ChatSource[];
		const errorThenComplete = reduceFrames([
			JSON.stringify({ done: true, error: 'first failed', error_code: 'first' }),
			JSON.stringify({ done: true, sources })
		]);
		expect(errorThenComplete.terminal).toBe('complete');
		expect(errorThenComplete.error).toBe('[first] first failed');
		expect(errorThenComplete.sources).toEqual(sources);

		const completeThenError = reduceFrames([
			JSON.stringify({ done: true, sources }),
			JSON.stringify({ done: true, error: 'second failed' })
		]);
		expect(completeThenError.terminal).toBe('error');
		expect(completeThenError.error).toBe('second failed');
		expect(completeThenError.sources).toEqual(sources);
	});

	test('ignores non-string content and non-true done flags', () => {
		const state = reduceFrames([
			'{"content":42,"done":"yes"}',
			'[]',
			'{"done":false,"content":"kept"}'
		]);
		expect(state).toEqual({
			content: 'kept',
			sources: null,
			pipeline: null,
			terminal: null,
			malformed: false,
			error: null
		});
	});
});

test.describe('chat-view-model source normalization', () => {
	test('normalizes object sources with explicit metadata and derived fallbacks', () => {
		const explicit = {
			canonical_label: 'Guideline PDF',
			display_label: 'Lipid Guideline (display)',
			label: 'Lipid Guideline',
			source: 'moh.gov.sg',
			source_url: 'https://www.moh.gov.sg/guideline.pdf',
			url: 'https://example.org/ignored',
			page: 4,
			source_type: 'pdf',
			source_class: 'guideline_pdf',
			domain: 'moh.gov.sg',
			domain_type: 'government',
			content_type: 'application/pdf'
		} as ChatSource;

		expect(normalizeChatSource(explicit)).toEqual({
			canonicalLabel: 'Guideline PDF',
			displayLabel: 'Lipid Guideline (display)',
			source: 'moh.gov.sg',
			url: 'https://www.moh.gov.sg/guideline.pdf',
			page: 4,
			sourceType: 'pdf',
			sourceClass: 'guideline_pdf',
			domain: 'moh.gov.sg',
			domainType: 'government',
			contentType: 'application/pdf',
			key: 'moh.gov.sg::4'
		});

		const derived = {
			label: 'HealthHub Cholesterol Guide',
			source: 'healthhub.sg',
			url: 'https://www.healthhub.sg/a-z'
		} as ChatSource;

		expect(normalizeChatSource(derived)).toEqual({
			canonicalLabel: 'HealthHub Cholesterol Guide',
			displayLabel: 'HealthHub Cholesterol Guide',
			source: 'healthhub.sg',
			url: 'https://www.healthhub.sg/a-z',
			page: undefined,
			sourceType: 'other',
			sourceClass: 'unknown',
			domain: 'www.healthhub.sg',
			domainType: 'unknown',
			contentType: undefined,
			key: 'healthhub.sg::'
		});

		expect(normalizeChatSource({} as ChatSource)).toEqual({
			canonicalLabel: 'Unknown source',
			displayLabel: 'Unknown source',
			source: 'Unknown source',
			url: null,
			page: undefined,
			sourceType: 'other',
			sourceClass: 'unknown',
			domain: null,
			domainType: 'unknown',
			contentType: undefined,
			key: 'Unknown source::'
		});
	});

	test('normalizes legacy string sources and infers type, domain and key', () => {
		const pdfUrl = 'https://example.org/guide.pdf';
		expect(normalizeChatSource(pdfUrl)).toEqual({
			canonicalLabel: pdfUrl,
			displayLabel: pdfUrl,
			source: pdfUrl,
			url: pdfUrl,
			sourceType: 'pdf',
			sourceClass: 'unknown',
			domain: 'example.org',
			domainType: 'organization',
			key: `${pdfUrl}::`
		});

		expect(normalizeChatSource('healthhub.sg')).toEqual({
			canonicalLabel: 'healthhub.sg',
			displayLabel: 'healthhub.sg',
			source: 'healthhub.sg',
			url: null,
			sourceType: 'other',
			sourceClass: 'unknown',
			domain: null,
			domainType: 'unknown',
			key: 'healthhub.sg::'
		});

		expect(normalizeChatSource('https://example.org/table.csv')).toEqual({
			canonicalLabel: 'https://example.org/table.csv',
			displayLabel: 'https://example.org/table.csv',
			source: 'https://example.org/table.csv',
			url: 'https://example.org/table.csv',
			sourceType: 'reference_csv',
			sourceClass: 'reference_csv',
			domain: 'example.org',
			domainType: 'organization',
			key: 'https://example.org/table.csv::'
		});

		expect(
			normalizeChatSource('https://example.org/pages/guide.html').sourceType
		).toBe('html');
		expect(normalizeChatSource('https://example.org/notes.md').sourceType).toBe('html');
	});

	test('deduplicates sources by key preserving first occurrence', () => {
		expect(getRenderableSources(pipelineChatSources() as unknown as ChatSource[])).toHaveLength(2);
		expect(getRenderableSources([])).toEqual([]);

		const duplicatedStrings = getRenderableSources([
			'healthhub.sg',
			'https://example.org/a.pdf',
			'https://example.org/a.pdf'
		]);
		expect(duplicatedStrings.map((source) => source.key)).toEqual([
			'healthhub.sg::',
			'https://example.org/a.pdf::'
		]);
	});

	test('builds source type and class distributions skipping unknown values', () => {
		const sources = getRenderableSources([
			{ source: 'a', source_type: 'pdf', source_class: 'guideline_pdf' } as ChatSource,
			{ source: 'b', source_type: 'pdf', source_class: 'guideline_pdf' } as ChatSource,
			{ source: 'c.csv', source_type: 'reference_csv', source_class: 'reference_csv' } as ChatSource,
			{ source: 'd', source_type: 'custom_type', source_class: 'custom_class' } as ChatSource,
			{ source: 'e', source_type: 'other', source_class: 'unknown' } as ChatSource,
			{ source: 'f', source_type: 'unknown', source_class: 'guideline_html' } as ChatSource
		]);

		const typeLabel = (value: string) =>
			labelOrDefault(value, CHAT_SOURCE_TYPE_LABELS, titleCase);
		const classLabel = (value: string) => labelOrDefault(value, SOURCE_CLASS_LABELS, titleCase);

		expect(buildSourceDistribution(sources, 'sourceType', typeLabel)).toEqual({
			PDF: 2,
			'Reference CSV': 1,
			'Custom Type': 1,
			Other: 1
		});
		expect(buildSourceDistribution(sources, 'sourceClass', classLabel)).toEqual({
			'Guideline PDF': 2,
			'Reference CSV': 1,
			'Custom Class': 1,
			'Guideline HTML': 1
		});
	});
});

test.describe('chat-view-model turns and display formatting', () => {
	test('summarizes turns with assistant-only numbering and nearest preceding question', () => {
		const messages: Message[] = [
			{ role: 'user', content: 'Question one' },
			{ role: 'assistant', content: 'Answer one', status: 'complete' },
			{ role: 'user', content: 'Question two' },
			{ role: 'assistant', content: 'Answer two', status: 'error' },
			{ role: 'user', content: 'Question three' },
			{ role: 'assistant', content: 'Answer three' }
		];

		expect(summarizeTurns(messages)).toEqual([
			{ index: 1, number: 1, question: 'Question one', status: 'complete' },
			{ index: 3, number: 2, question: 'Question two', status: 'error' },
			{ index: 5, number: 3, question: 'Question three', status: undefined }
		]);
	});

	test('uses the Recorded turn fallback and preserves empty user content', () => {
		const messages: Message[] = [
			{ role: 'assistant', content: 'Orphan', status: 'incomplete' },
			{ role: 'user', content: 'Question' },
			{ role: 'assistant', content: 'Answer one', status: 'complete' },
			{ role: 'assistant', content: 'Answer two', status: 'pending' },
			{ role: 'user', content: '' },
			{ role: 'assistant', content: 'Answer three', status: 'error' }
		];

		expect(summarizeTurns(messages)).toEqual([
			{ index: 0, number: 1, question: 'Recorded turn', status: 'incomplete' },
			{ index: 2, number: 2, question: 'Question', status: 'complete' },
			{ index: 3, number: 3, question: 'Question', status: 'pending' },
			{ index: 5, number: 4, question: '', status: 'error' }
		]);
		expect(summarizeTurns([{ role: 'user', content: 'No assistant reply' }])).toEqual([]);
	});

	test('extracts retrieval config from the first step that has search_mode', () => {
		const pipeline = pipelineTrace() as unknown as PipelineTrace;
		expect(extractRetrievalConfig(pipeline)).toBeNull();

		const withSteps = {
			...pipeline,
			retrieval: {
				...pipeline.retrieval,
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

	test('formats message status and time', () => {
		expect(formatMessageStatus(undefined)).toBe('Recorded');
		expect(formatMessageStatus('' as unknown as MessageStatus)).toBe('Recorded');
		expect(formatMessageStatus('pending')).toBe('Pending');
		expect(formatMessageStatus('complete')).toBe('Complete');
		expect(formatMessageStatus('incomplete')).toBe('Incomplete');
		expect(formatMessageStatus('error')).toBe('Error');

		const timestamp = Date.UTC(2026, 3, 18, 12, 34, 0);
		expect(formatMessageTime(timestamp)).toBe(
			new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
		);
	});

	test('detects assistant pipeline traces', () => {
		const pipeline = pipelineTrace() as unknown as PipelineTrace;
		expect(hasPipeline({ role: 'assistant', content: '', pipeline })).toBe(true);
		expect(hasPipeline({ role: 'assistant', content: '' })).toBe(false);
		expect(hasPipeline({ role: 'user', content: '', pipeline })).toBe(false);
		expect(
			hasPipeline({ role: 'assistant', content: '', pipeline: null as unknown as PipelineTrace })
		).toBe(true);
	});
});

function defaultChatFrames() {
	return [
		{ content: ASSISTANT_MESSAGE, done: false },
		{ content: '', done: true, sources: [], pipeline: null }
	];
}

async function mockChatPage(
	page: Page,
	frames: readonly unknown[] = defaultChatFrames(),
	options: { hold?: Promise<unknown> } = {}
) {
	await denyUnmockedRequests(page);
	await mockChatStream(page, { frames, hold: options.hold });
	await mockHistory(page);
	await mockHealth(page);
}

async function sendQuestion(page: Page, question: string) {
	await page.locator('.chat-container[data-hydrated="true"]').waitFor();
	await page.locator('textarea').fill(question);
	await page.getByRole('button', { name: 'Send' }).click();
}

test.describe('chat page pinned behaviors', () => {
	test('stale stream after clear cannot update the page', async ({ page }) => {
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		await mockChatPage(
			page,
			[
				{ content: 'Late answer', done: false },
				{ content: '', done: true, sources: [], pipeline: null }
			],
			{ hold: gate }
		);
		await page.goto('/ask');
		await sendQuestion(page, 'Question before clear');
		await expect(page.locator('.message.user')).toBeVisible();
		await expect(page.locator('.message.assistant.loading')).toBeVisible();

		await page.getByRole('button', { name: 'New Chat' }).click();
		await expect(page.locator('.message')).toHaveCount(0);
		await expect(page.locator('.welcome')).toBeVisible();

		release?.();
		await page.waitForTimeout(250);
		await expect(page.locator('.message')).toHaveCount(0);
		await expect(page.locator('.welcome')).toBeVisible();
	});

	test('Ask again resends the preceding question after an incomplete stream', async ({ page }) => {
		let chatRequests = 0;
		page.on('request', (request) => {
			if (new URL(request.url()).pathname.endsWith('/chat')) chatRequests += 1;
		});
		await mockChatPage(page, [{ content: 'Partial answer', done: false }]);
		await page.goto('/ask');
		await sendQuestion(page, 'What is LDL?');

		const firstAssistant = page.locator('.message.assistant').last();
		await expect(firstAssistant).toContainText('Partial answer');
		await expect(firstAssistant.locator('.turn-status')).toHaveText('Incomplete');
		await firstAssistant.getByRole('button', { name: 'Ask again' }).click();

		await expect(page.locator('.message.user')).toHaveCount(2);
		await expect(page.locator('.message.user').last()).toContainText('What is LDL?');
		await expect.poll(() => chatRequests).toBe(2);
		await expect(page.locator('.message.assistant').last()).toContainText('Partial answer');
		await expect(page.locator('.message.assistant')).toHaveCount(2);
	});

	test('failed clear keeps the turns and reports the error', async ({ page }) => {
		await denyUnmockedRequests(page);
		await mockChatStream(page, { frames: defaultChatFrames() });
		await mockHistory(page, {
			onDelete: async (route) => {
				await route.fulfill({
					status: 500,
					contentType: 'application/json',
					body: JSON.stringify({ detail: 'Clear failed' })
				});
			}
		});
		await mockHealth(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Keep this turn');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		await expect(assistant.locator('.turn-status')).toHaveText('Complete');

		await page.getByRole('button', { name: 'New Chat' }).click();
		await expect(page.locator('div.error')).toContainText('Clear failed');
		await expect(page.locator('.message.user')).toHaveCount(1);
		await expect(page.locator('.message.assistant')).toHaveCount(1);
		await expect(page.locator('.welcome')).toHaveCount(0);
	});

	test('copy message success shows the copied affordance', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await mockChatPage(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Copy this answer');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		const copyButton = assistant.locator('.copy-btn');
		await expect(copyButton).toHaveText('Copy');
		await copyButton.click();
		await expect(copyButton).toHaveText('✓ Copied');
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
			ASSISTANT_MESSAGE
		);
	});

	test('copy message denial leaves the copy button unchanged and shows no error', async ({
		page
	}) => {
		await mockChatPage(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Deny copy');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		await page.evaluate(() => {
			const holder = window as typeof window & { __clipboardDenied?: boolean };
			holder.__clipboardDenied = false;
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: () => {
						holder.__clipboardDenied = true;
						return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
					}
				}
			});
		});

		const copyButton = assistant.locator('.copy-btn');
		await copyButton.click();
		await expect
			.poll(() =>
				page.evaluate(() =>
					Boolean((window as typeof window & { __clipboardDenied?: boolean }).__clipboardDenied)
				)
			)
			.toBe(true);
		await expect(copyButton).toHaveText('Copy');
		await expect(page.locator('div.error')).toHaveCount(0);
	});

	test('copy message denial reports Copy failed without an unhandled rejection', async ({
		page
	}) => {
		await mockChatPage(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Deny copy with feedback');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		await page.evaluate(() => {
			const holder = window as typeof window & {
				__clipboardDenied?: boolean;
				__unhandledRejections?: unknown[];
			};
			holder.__clipboardDenied = false;
			holder.__unhandledRejections = [];
			window.addEventListener('unhandledrejection', (event) => {
				holder.__unhandledRejections?.push(event.reason);
			});
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: () => {
						holder.__clipboardDenied = true;
						return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
					}
				}
			});
		});

		const copyButton = assistant.locator('.copy-btn');
		await copyButton.click();
		await expect
			.poll(() =>
				page.evaluate(() =>
					Boolean((window as typeof window & { __clipboardDenied?: boolean }).__clipboardDenied)
				)
			)
			.toBe(true);
		await expect(copyButton).toHaveText('Copy');
		const failureStatus = assistant.locator('.copy-status[role="status"]');
		await expect(failureStatus).toHaveText('Copy failed');
		await expect(failureStatus).toBeVisible();
		await page.waitForTimeout(100);
		const unhandledRejections = await page.evaluate(
			() =>
				(window as typeof window & { __unhandledRejections?: unknown[] }).__unhandledRejections
					?.length ?? 0
		);
		expect(unhandledRejections).toBe(0);
		await expect(page.locator('div.error')).toHaveCount(0);
	});

	test('copy status reflects only the latest attempt', async ({ page }) => {
		await mockChatPage(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Copy status race');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		await page.evaluate(() => {
			let call = 0;
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: () => {
						call += 1;
						if (call === 2) return Promise.resolve();
						return Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
					}
				}
			});
		});

		const copyButton = assistant.locator('.copy-btn');
		const failureStatus = assistant.locator('.copy-status[role="status"]');
		await copyButton.click();
		await expect(failureStatus).toHaveText('Copy failed', { timeout: 500 });
		await expect(copyButton).toHaveText('Copy');

		await copyButton.click();
		await expect(copyButton).toHaveText('✓ Copied', { timeout: 500 });
		expect(await failureStatus.count()).toBe(0);

		await copyButton.click();
		await expect(failureStatus).toHaveText('Copy failed', { timeout: 500 });
		await expect(copyButton).toHaveText('Copy', { timeout: 500 });
	});

	test('superseded clipboard result is ignored out of order', async ({ page }) => {
		await mockChatPage(page);
		await page.goto('/ask');
		await sendQuestion(page, 'Copy status out of order');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText(ASSISTANT_MESSAGE);
		await page.evaluate(() => {
			const holder = window as typeof window & {
				__copySettlers?: Array<{ resolve: () => void; reject: (reason: unknown) => void }>;
			};
			holder.__copySettlers = [];
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: {
					writeText: () =>
						new Promise<void>((resolve, reject) => {
							holder.__copySettlers?.push({ resolve, reject });
						})
				}
			});
		});

		const copyButton = assistant.locator('.copy-btn');
		const failureStatus = assistant.locator('.copy-status[role="status"]');
		await copyButton.click();
		await copyButton.click();
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as typeof window & { __copySettlers?: unknown[] }).__copySettlers?.length ??
						0
				)
			)
			.toBe(2);

		await page.evaluate(() => {
			const settlers = (window as typeof window & {
				__copySettlers?: Array<{ resolve: () => void }>;
			}).__copySettlers;
			settlers?.[1]?.resolve();
		});
		await expect(copyButton).toHaveText('✓ Copied', { timeout: 500 });

		await page.evaluate(() => {
			const settlers = (window as typeof window & {
				__copySettlers?: Array<{ reject: (reason: unknown) => void }>;
			}).__copySettlers;
			settlers?.[0]?.reject(new DOMException('Permission denied', 'NotAllowedError'));
		});
		await page.waitForTimeout(100);
		await expect(copyButton).toHaveText('✓ Copied');
		expect(await failureStatus.count()).toBe(0);
	});

	test('malformed frames retain partial output and surface the EOF error', async ({ page }) => {
		await mockChatPage(page, ['not-json', { content: 'Partial answer', done: false }]);
		await page.goto('/ask');
		await sendQuestion(page, 'Malformed stream');

		const assistant = page.locator('.message.assistant').last();
		await expect(assistant).toContainText('Partial answer');
		await expect(assistant.locator('.turn-status')).toHaveText('Incomplete');
		await expect(page.locator('div.error')).toContainText(
			'The response stream contained malformed events; partial output is retained.'
		);
	});
});
