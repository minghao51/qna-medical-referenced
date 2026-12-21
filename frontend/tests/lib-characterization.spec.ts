import { test, expect } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { formatPercent as formatModulePercent, formatScore } from '../src/lib/utils/format';
import { getSafeExternalUrl } from '../src/lib/utils/url';
import { calculateHealthScore, getHealthColor, getHealthGrade } from '../src/lib/utils/health-score';
import * as evalUtils from '../src/lib/utils/eval';
import * as exportUtils from '../src/lib/utils/export';
import { chatFetchRequest } from '../src/lib/utils/api';
import type { AblationRun, EvaluationHistoryRun, EvaluationResponse } from '../src/lib/types';

type ApiModule = typeof import('../src/lib/utils/api');

function withWindow<T>(
	location: { hostname: string; origin: string },
	run: () => T
): T {
	const holder = globalThis as unknown as Record<string, unknown>;
	const previous = holder.window;
	holder.window = { location };
	try {
		return run();
	} finally {
		if (previous === undefined) Reflect.deleteProperty(holder, 'window');
		else holder.window = previous;
	}
}

async function withApiModule<T>(
	viteApiUrl: string | undefined,
	run: (api: ApiModule) => T | Promise<T>
): Promise<T> {
	const previous = process.env.VITE_API_URL;
	if (viteApiUrl === undefined) delete process.env.VITE_API_URL;
	else process.env.VITE_API_URL = viteApiUrl;
	const server = await createServer({
		configFile: false,
		cacheDir: join(tmpdir(), 'qna-frontend-vite-test-cache'),
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true },
		logLevel: 'silent'
	});
	try {
		const api = (await server.ssrLoadModule('/src/lib/utils/api.ts')) as ApiModule;
		return await run(api);
	} finally {
		await server.close();
		if (previous === undefined) delete process.env.VITE_API_URL;
		else process.env.VITE_API_URL = previous;
	}
}

test.describe('format.ts', () => {
	test('formats scores as a percentage with one decimal place', () => {
		expect(formatScore(0)).toBe('0.0');
		expect(formatScore(0.5)).toBe('50.0');
		expect(formatScore(1)).toBe('100.0');
		expect(formatScore(-0.125)).toBe('-12.5');
		expect(formatScore(1.234)).toBe('123.4');
	});

	test('formats percent values with default and explicit digits', () => {
		expect(formatModulePercent(0.5)).toBe('50.0%');
		expect(formatModulePercent(0.5, 0)).toBe('50%');
		expect(formatModulePercent(0.12345, 3)).toBe('12.345%');
		expect(formatModulePercent(0)).toBe('0.0%');
		expect(formatModulePercent(-0.5)).toBe('-50.0%');
	});

	test('pins current non-finite and nullish behavior', () => {
		expect(formatScore(NaN)).toBe('NaN');
		expect(formatScore(Infinity)).toBe('Infinity');
		expect(formatScore(null as unknown as number)).toBe('0.0');
		expect(formatScore(undefined as unknown as number)).toBe('NaN');
		expect(formatModulePercent(NaN)).toBe('NaN%');
		expect(formatModulePercent(null as unknown as number)).toBe('0.0%');
		expect(formatModulePercent(undefined as unknown as number)).toBe('NaN%');
	});
});

test.describe('url.ts getSafeExternalUrl', () => {
	test('accepts only absolute http and https URLs', () => {
		expect(getSafeExternalUrl('https://example.com')).toBe('https://example.com/');
		expect(getSafeExternalUrl('http://localhost:8000/foo?x=1#h')).toBe(
			'http://localhost:8000/foo?x=1#h'
		);
		expect(getSafeExternalUrl('HTTPS://Example.com/Path')).toBe('https://example.com/Path');
	});

	test('rejects missing, relative and unsafe schemes', () => {
		expect(getSafeExternalUrl(null)).toBeNull();
		expect(getSafeExternalUrl(undefined)).toBeNull();
		expect(getSafeExternalUrl('')).toBeNull();
		expect(getSafeExternalUrl('/relative/path')).toBeNull();
		expect(getSafeExternalUrl('//example.com/path')).toBeNull();
		expect(getSafeExternalUrl('javascript:alert(1)')).toBeNull();
		expect(getSafeExternalUrl('data:text/html,hi')).toBeNull();
		expect(getSafeExternalUrl('ftp://example.com/file')).toBeNull();
		expect(getSafeExternalUrl('mailto:test@example.com')).toBeNull();
		expect(getSafeExternalUrl('http://')).toBeNull();
	});
});

test.describe('health-score.ts', () => {
	test('returns zero when retrieval metrics are absent', () => {
		expect(calculateHealthScore({} as EvaluationResponse)).toBe(0);
		expect(
			calculateHealthScore({ summary: { failed_thresholds_count: 0 } } as EvaluationResponse)
		).toBe(0);
	});

	test('weights retrieval, data quality, performance and completeness', () => {
		const perfect = {
			retrieval_metrics: { hit_rate_at_k: 1, mrr: 1, latency_p50_ms: 100, latency_p95_ms: 100 },
			summary: { failed_thresholds_count: 0 }
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(perfect)).toBe(85);

		const boundaryLatency = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 500, latency_p95_ms: 2000 },
			summary: { failed_thresholds_count: 1 }
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(boundaryLatency)).toBe(35);

		const degradedLatency = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 600, latency_p95_ms: 2200 },
			summary: { failed_thresholds_count: 0 }
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(degradedLatency)).toBe(43);

		const floorLatency = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 2000, latency_p95_ms: 5000 },
			summary: { failed_thresholds_count: 1 }
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(floorLatency)).toBe(15);
	});

	test('defaults data quality to 50 when no step metrics are present', () => {
		const base = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 500, latency_p95_ms: 2000 },
			summary: { failed_thresholds_count: 1 }
		};
		expect(calculateHealthScore(base as unknown as EvaluationResponse)).toBe(35);
		expect(calculateHealthScore({ ...base, step_metrics: {} } as unknown as EvaluationResponse)).toBe(
			35
		);
		expect(
			calculateHealthScore({
				...base,
				step_metrics: { l4: { aggregate: {}, records: [], findings: [] } }
			} as unknown as EvaluationResponse)
		).toBe(35);
	});

	test('computes step metric quality and treats missing aggregate values as zero', () => {
		const combined = {
			retrieval_metrics: {
				hit_rate_at_k: 1,
				mrr: 0.5,
				latency_p50_ms: 100,
				latency_p95_ms: 100
			},
			summary: { failed_thresholds_count: 0 },
			step_metrics: {
				l1: {
					aggregate: { content_density_mean: 0.8, boilerplate_ratio_mean: 0.1 },
					records: [],
					findings: []
				},
				l2: {
					aggregate: { page_extraction_coverage: 0.9, empty_page_rate: 0.05 },
					records: [],
					findings: []
				},
				l3: {
					aggregate: { section_integrity_rate: 0.7, duplicate_chunk_rate: 0.2 },
					records: [],
					findings: []
				},
				l5: {
					aggregate: { embedding_dim_consistent: true, short_content_rate: 0.1 },
					records: [],
					findings: []
				}
			}
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(combined)).toBeCloseTo(86.8025, 6);

		const l1Empty = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 500, latency_p95_ms: 2000 },
			summary: { failed_thresholds_count: 1 },
			step_metrics: { l1: { aggregate: {}, records: [], findings: [] } }
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(l1Empty)).toBeCloseTo(32, 6);

		const l5Inconsistent = {
			retrieval_metrics: { hit_rate_at_k: 0, mrr: 0, latency_p50_ms: 500, latency_p95_ms: 2000 },
			summary: { failed_thresholds_count: 1 },
			step_metrics: {
				l5: {
					aggregate: { embedding_dim_consistent: false, short_content_rate: 0.1 },
					records: [],
					findings: []
				}
			}
		} as unknown as EvaluationResponse;
		expect(calculateHealthScore(l5Inconsistent)).toBeCloseTo(28.1, 6);
	});

	test('maps scores to letter grades at the boundaries', () => {
		expect(getHealthGrade(90)).toBe('A');
		expect(getHealthGrade(89.999)).toBe('B');
		expect(getHealthGrade(80)).toBe('B');
		expect(getHealthGrade(79.999)).toBe('C');
		expect(getHealthGrade(70)).toBe('C');
		expect(getHealthGrade(69.999)).toBe('D');
		expect(getHealthGrade(60)).toBe('D');
		expect(getHealthGrade(59.999)).toBe('F');
		expect(getHealthGrade(0)).toBe('F');
		expect(getHealthGrade(-10)).toBe('F');
		expect(getHealthGrade(NaN)).toBe('F');
		expect(getHealthGrade(Infinity)).toBe('A');
	});

	test('maps known grades to colors and unknown values to the fallback', () => {
		expect(getHealthColor('A')).toBe('#4caf50');
		expect(getHealthColor('B')).toBe('#8bc34a');
		expect(getHealthColor('C')).toBe('#ff9800');
		expect(getHealthColor('D')).toBe('#ff5722');
		expect(getHealthColor('F')).toBe('#f44336');
		expect(getHealthColor('a')).toBe('#f44336');
		expect(getHealthColor('')).toBe('#f44336');
		expect(getHealthColor('unknown')).toBe('#f44336');
	});
});

test.describe('conversation-state.svelte.ts createChatState', () => {
	let createChatState: typeof import('../src/lib/conversation-state.svelte').createChatState;

	test.beforeAll(async () => {
		const holder = globalThis as unknown as Record<string, unknown>;
		holder.$state = (value: unknown) => value;
		({ createChatState } = await import('../src/lib/conversation-state.svelte'));
	});

	test('starts empty and applies message and draft transitions', () => {
		const state = createChatState();
		expect(state.messages).toEqual([]);
		expect(state.draft).toBe('');

		state.draft = 'unfinished draft';
		expect(state.draft).toBe('unfinished draft');

		const first = [{ role: 'user' as const, content: 'hello' }];
		state.messages = first;
		expect(state.messages).toEqual(first);

		state.messages = [...state.messages, { role: 'assistant', content: 'reply' }];
		expect(state.messages).toHaveLength(2);

		state.draft = '';
		state.messages = [];
		expect(state.draft).toBe('');
		expect(state.messages).toEqual([]);
	});

	test('keeps factory instances independent', () => {
		const left = createChatState();
		const right = createChatState();
		left.draft = 'left draft';
		left.messages = [{ role: 'user', content: 'left' }];
		expect(right.draft).toBe('');
		expect(right.messages).toEqual([]);
		expect(left.draft).toBe('left draft');
		expect(left.messages).toHaveLength(1);
	});
});

interface FakeAnchor {
	href: string;
	download: string;
	clickCount: number;
	click(): void;
}

function installDownloadStubs() {
	const downloads: FakeAnchor[] = [];
	const blobs: Blob[] = [];
	const revoked: string[] = [];
	const originalCreate = URL.createObjectURL;
	const originalRevoke = URL.revokeObjectURL;
	const holder = globalThis as unknown as Record<string, unknown>;
	const originalDocument = holder.document;
	let counter = 0;

	URL.createObjectURL = (blob: Blob | MediaSource) => {
		blobs.push(blob as Blob);
		counter += 1;
		return `blob:test-${counter}`;
	};
	URL.revokeObjectURL = (url: string) => {
		revoked.push(url);
	};
	Object.defineProperty(globalThis, 'document', {
		configurable: true,
		writable: true,
		value: {
			createElement(tag: string) {
				if (tag !== 'a') throw new Error(`unexpected element ${tag}`);
				const anchor: FakeAnchor = {
					href: '',
					download: '',
					clickCount: 0,
					click() {
						this.clickCount += 1;
					}
				};
				downloads.push(anchor);
				return anchor;
			},
			querySelectorAll() {
				return [];
			}
		}
	});

	return {
		downloads,
		blobs,
		revoked,
		restore() {
			URL.createObjectURL = originalCreate;
			URL.revokeObjectURL = originalRevoke;
			if (originalDocument === undefined) Reflect.deleteProperty(holder, 'document');
			else Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: originalDocument });
		}
	};
}

test.describe('export.ts', () => {
	test('flattens summary, retrieval and step metrics into CSV rows', async () => {
		const env = installDownloadStubs();
		try {
			const data = {
				run_dir: 'run-1',
				summary: {
					run_dir: 'run-1',
					duration_s: 1.5,
					status: 'ok',
					failed_thresholds_count: 0
				},
				retrieval_metrics: { hit_rate_at_k: 1, mrr: 0.5, hyde_enabled: true },
				step_metrics: {
					l1: {
						aggregate: {
							pairs_evaluated: 12,
							flag: true,
							label: 'abc',
							nested: { a: 1 },
							nullable: null,
							skipped: undefined
						},
						records: [],
						findings: []
					}
				}
			} as unknown as EvaluationResponse;

			await exportUtils.exportToCSV(data);

			expect(env.blobs).toHaveLength(1);
			expect(env.blobs[0].type).toBe('text/csv');
			expect(await env.blobs[0].text()).toBe(
				[
					'stage,metric,value',
					'summary,run_dir,run-1',
					'summary,duration_s,1.5',
					'summary,status,ok',
					'summary,failed_thresholds_count,0',
					'retrieval,hit_rate_at_k,1.0000',
					'retrieval,mrr,0.5000',
					'l1,pairs_evaluated,12.0000',
					'l1,flag,true',
					'l1,label,"abc"',
					'l1,nested,{"a":1}',
					'l1,nullable,null'
				].join('\n')
			);
			expect(env.downloads).toEqual([
				{ href: 'blob:test-1', download: 'evaluation-run-1.csv', clickCount: 1, click: expect.any(Function) }
			]);
			expect(env.revoked).toEqual(['blob:test-1']);
		} finally {
			env.restore();
		}
	});

	test('uses N/A for nullish summary fields and honors a custom filename', async () => {
		const env = installDownloadStubs();
		try {
			const data = {
				run_dir: 'run-2',
				summary: {
					run_dir: 'run-2',
					duration_s: null,
					status: null,
					failed_thresholds_count: null
				}
			} as unknown as EvaluationResponse;
			await exportUtils.exportToCSV(data, 'custom.csv');
			expect(await env.blobs[0].text()).toBe(
				[
					'stage,metric,value',
					'summary,run_dir,run-2',
					'summary,duration_s,N/A',
					'summary,status,N/A',
					'summary,failed_thresholds_count,N/A'
				].join('\n')
			);
			expect(env.downloads[0].download).toBe('custom.csv');
		} finally {
			env.restore();
		}
	});

	test('skips absent sections and empty aggregates', async () => {
		const env = installDownloadStubs();
		try {
			const data = {
				run_dir: 'run-3',
				step_metrics: { l1: { records: [], findings: [] } }
			} as unknown as EvaluationResponse;
			await exportUtils.exportToCSV(data);
			expect(await env.blobs[0].text()).toBe('stage,metric,value');
			expect(env.downloads[0].download).toBe('evaluation-run-3.csv');
		} finally {
			env.restore();
		}
	});

	test('exports JSON and generic blobs with default and custom names', async () => {
		const env = installDownloadStubs();
		try {
			const data = { run_dir: 'run-json', summary: { status: 'ok' } } as unknown as EvaluationResponse;
			await exportUtils.exportToJSON(data);
			expect(env.blobs[0].type).toBe('application/json');
			expect(await env.blobs[0].text()).toBe(JSON.stringify(data, null, 2));
			expect(env.downloads[0].download).toBe('evaluation-run-json.json');
			expect(env.revoked).toEqual(['blob:test-1']);

			await exportUtils.exportToJSON(data, 'named.json');
			expect(env.downloads[1].download).toBe('named.json');

			exportUtils.downloadBlob('payload', 'file.txt', 'text/plain');
			expect(env.blobs[2].type).toBe('text/plain');
			expect(await env.blobs[2].text()).toBe('payload');
			expect(env.downloads[2].download).toBe('file.txt');
			expect(env.revoked).toEqual(['blob:test-1', 'blob:test-2', 'blob:test-3']);
		} finally {
			env.restore();
		}
	});

	test('exports chart canvases and swallows individual canvas failures', async () => {
		const env = installDownloadStubs();
		const originalError = console.error;
		const errors: unknown[][] = [];
		console.error = (...args: unknown[]) => errors.push(args);
		try {
			const selectorCalls: string[] = [];
			const canvases = [
				{
					toDataURL: () => 'data:image/png;base64,AAA',
					closest: () => ({
						querySelector: () => ({ textContent: 'Quality Distribution' })
					})
				},
				{
					toDataURL: () => 'data:image/png;base64,BBB',
					closest: () => null
				},
				{
					toDataURL: () => {
						throw new Error('canvas failed');
					},
					closest: () => null
				}
			];
			Object.defineProperty(globalThis, 'document', {
				configurable: true,
				writable: true,
				value: {
					createElement: () => {
						const anchor: FakeAnchor = {
							href: '',
							download: '',
							clickCount: 0,
							click() {
								this.clickCount += 1;
							}
						};
						env.downloads.push(anchor);
						return anchor;
					},
					querySelectorAll(selector: string) {
						selectorCalls.push(selector);
						return canvases;
					}
				}
			});

			await exportUtils.exportCharts();
			expect(selectorCalls).toEqual(['.chart-card canvas, .data-quality-section canvas']);
			expect(env.downloads.map((anchor) => anchor.download)).toEqual([
				'quality-distribution.png',
				'chart-1.png'
			]);
			expect(env.downloads.map((anchor) => anchor.href)).toEqual([
				'data:image/png;base64,AAA',
				'data:image/png;base64,BBB'
			]);
			expect(errors).toHaveLength(1);
			expect(errors[0][0]).toBe('Failed to export chart:');
		} finally {
			console.error = originalError;
			env.restore();
		}
	});
});

test.describe('eval.ts date, history and label helpers', () => {
	test('parseRunDate parses run-dir timestamps and rejects invalid input', () => {
		expect(evalUtils.parseRunDate('20260418T120000Z')?.toISOString()).toBe(
			'2026-04-18T12:00:00.000Z'
		);
		expect(evalUtils.parseRunDate('20260320T101010.123456Z_baseline')?.toISOString()).toBe(
			'2026-03-20T10:10:10.123Z'
		);
		expect(evalUtils.parseRunDate('20260320T101010.5Z')?.toISOString()).toBe(
			'2026-03-20T10:10:10.500Z'
		);
		expect(evalUtils.parseRunDate(null)).toBeNull();
		expect(evalUtils.parseRunDate(undefined)).toBeNull();
		expect(evalUtils.parseRunDate('')).toBeNull();
		expect(evalUtils.parseRunDate('not-a-date')).toBeNull();
		expect(evalUtils.parseRunDate('2026-04-18T12:00:00Z')).toBeNull();
	});

	test('extractRunTimestamp prefers timestamp and falls back to run_dir', () => {
		const withTimestamp = {
			run_dir: 'fallback-run',
			timestamp: '20260418T120000Z'
		} as EvaluationHistoryRun;
		expect(evalUtils.extractRunTimestamp(withTimestamp)).toBe('20260418T120000Z');

		const emptyTimestamp = {
			run_dir: 'fallback-run',
			timestamp: ''
		} as EvaluationHistoryRun;
		expect(evalUtils.extractRunTimestamp(emptyTimestamp)).toBe('fallback-run');

		const nullTimestamp = {
			run_dir: 'fallback-run',
			timestamp: null
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.extractRunTimestamp(nullTimestamp)).toBe('fallback-run');

		const missingTimestamp = { run_dir: 'fallback-run' } as unknown as EvaluationHistoryRun;
		expect(evalUtils.extractRunTimestamp(missingTimestamp)).toBe('fallback-run');

		const emptyRun = { run_dir: '' } as unknown as EvaluationHistoryRun;
		expect(evalUtils.extractRunTimestamp(emptyRun)).toBe('');
	});

	test('formatRunTimestamp and formatRunTimestampWithZone parse valid values and echo invalid ones', () => {
		const options: Intl.DateTimeFormatOptions = {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			second: '2-digit',
			timeZone: 'UTC'
		};
		const run = {
			run_dir: '20260418T120000Z',
			timestamp: '20260418T120000Z'
		} as EvaluationHistoryRun;
		expect(evalUtils.formatRunTimestamp(run, options)).toBe(
			new Date(Date.UTC(2026, 3, 18, 12, 0, 0)).toLocaleString(undefined, options)
		);

		const fractionalRun = {
			run_dir: '20260320T101010.123456Z_baseline'
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.formatRunTimestamp(fractionalRun, options)).toBe(
			new Date(Date.UTC(2026, 2, 20, 10, 10, 10, 123)).toLocaleString(undefined, options)
		);

		const invalidRun = {
			run_dir: 'bad-run',
			timestamp: 'not-a-date'
		} as EvaluationHistoryRun;
		expect(evalUtils.formatRunTimestamp(invalidRun)).toBe('not-a-date');

		const emptyRun = { run_dir: '' } as unknown as EvaluationHistoryRun;
		expect(evalUtils.formatRunTimestamp(emptyRun)).toBe('N/A');

		expect(evalUtils.formatRunTimestampWithZone(run)).toBe(
			new Date(Date.UTC(2026, 3, 18, 12, 0, 0)).toLocaleString(undefined, {
				year: 'numeric',
				month: 'short',
				day: 'numeric',
				hour: 'numeric',
				minute: '2-digit',
				second: '2-digit',
				timeZoneName: 'short'
			})
		);
		expect(evalUtils.formatRunTimestampWithZone(invalidRun)).toBe('not-a-date');
	});

	test('selectionKey and historyLabel follow the recorded label precedence', () => {
		expect(evalUtils.selectionKey({ run_dir: 'abc' } as EvaluationHistoryRun)).toBe('local:abc');

		const named = {
			run_dir: 'run-1',
			timestamp: 'not-a-date',
			experiment_name: 'experiment',
			variant_name: 'variant'
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.historyLabel(named)).toBe('experiment');

		const variantOnly = {
			run_dir: 'run-1',
			timestamp: 'not-a-date',
			experiment_name: '',
			variant_name: 'variant'
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.historyLabel(variantOnly)).toBe('variant');

		const fallbackTimestamp = {
			run_dir: 'run-1',
			timestamp: 'not-a-date',
			experiment_name: '',
			variant_name: ''
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.historyLabel(fallbackTimestamp)).toBe('not-a-date');

		const noExperimentProperty = {
			run_dir: 'run-1',
			timestamp: 'not-a-date'
		} as EvaluationHistoryRun;
		expect(evalUtils.historyLabel(noExperimentProperty)).toBe('not-a-date');
	});

	test('retrievalMetric accepts finite numbers including zero and rejects the rest', () => {
		const run = {
			run_dir: 'run-1',
			timestamp: '20260418T120000Z',
			retrieval_metrics: {
				hit_rate_at_k: 0,
				mrr: NaN,
				latency_p50_ms: Infinity,
				precision_at_k: 0.5,
				recall_at_k: '0.5'
			}
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.retrievalMetric(run, 'hit_rate_at_k')).toBe(0);
		expect(evalUtils.retrievalMetric(run, 'mrr')).toBeNull();
		expect(evalUtils.retrievalMetric(run, 'latency_p50_ms')).toBeNull();
		expect(evalUtils.retrievalMetric(run, 'precision_at_k')).toBe(0.5);
		expect(evalUtils.retrievalMetric(run, 'recall_at_k')).toBeNull();
		expect(evalUtils.retrievalMetric(run, 'ndcg_at_k')).toBeNull();

		const missing = { run_dir: 'run-1', timestamp: '20260418T120000Z' } as EvaluationHistoryRun;
		expect(evalUtils.retrievalMetric(missing, 'hit_rate_at_k')).toBeNull();
	});

	test('runMetricLabels formats missing values and HyDE labels', () => {
		const missing = { run_dir: 'run-1', timestamp: '20260418T120000Z' } as EvaluationHistoryRun;
		expect(evalUtils.runMetricLabels(missing)).toEqual(['Hit N/A', 'MRR N/A', 'p50 N/A']);

		const values = {
			run_dir: 'run-1',
			timestamp: '20260418T120000Z',
			retrieval_metrics: {
				hit_rate_at_k: 0.8,
				mrr: 0.6459,
				latency_p50_ms: 226,
				hyde_enabled: false
			}
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.runMetricLabels(values)).toEqual(['Hit 80.0%', 'MRR 0.646', 'p50 226ms']);

		const hydeOn = {
			...values,
			retrieval_metrics: {
				...values.retrieval_metrics,
				hyde_enabled: true,
				hyde_hit_rate: null
			}
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.runMetricLabels(hydeOn)).toEqual([
			'Hit 80.0%',
			'MRR 0.646',
			'p50 226ms',
			'HyDE on'
		]);

		const hydeZero = {
			...values,
			retrieval_metrics: {
				...values.retrieval_metrics,
				hyde_enabled: true,
				hyde_hit_rate: 0
			}
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.runMetricLabels(hydeZero)[3]).toBe('HyDE 0.0%');

		const hydeValue = {
			...values,
			retrieval_metrics: {
				...values.retrieval_metrics,
				hyde_enabled: true,
				hyde_hit_rate: 0.75
			}
		} as unknown as EvaluationHistoryRun;
		expect(evalUtils.runMetricLabels(hydeValue)[3]).toBe('HyDE 75.0%');
	});

	test('summarizeAblation formats four labels and tolerates missing latency', () => {
		const run = {
			strategy: 'baseline',
			hit_rate_at_k: 0.8,
			mrr: 0.6459,
			ndcg_at_k: 0.7,
			latency_p50_ms: 226,
			is_baseline: true
		} as AblationRun;
		expect(evalUtils.summarizeAblation(run)).toEqual([
			'Hit 80.0%',
			'MRR 0.646',
			'nDCG 70.0%',
			'p50 226ms'
		]);

		const missingLatency = {
			strategy: 'baseline',
			hit_rate_at_k: 0.8,
			mrr: 0.6459,
			ndcg_at_k: 0.7,
			is_baseline: true
		} as AblationRun;
		expect(evalUtils.summarizeAblation(missingLatency)).toEqual([
			'Hit 80.0%',
			'MRR 0.646',
			'nDCG 70.0%',
			'p50 N/A'
		]);
	});

	test('formatPercent and formatDecimal handle non-finite values and digits', () => {
		expect(evalUtils.formatPercent(0.5)).toBe('50.0%');
		expect(evalUtils.formatPercent(0.5, 0)).toBe('50%');
		expect(evalUtils.formatPercent(0.5, 3)).toBe('50.000%');
		expect(evalUtils.formatPercent(0)).toBe('0.0%');
		expect(evalUtils.formatPercent(-0.5)).toBe('-50.0%');
		expect(evalUtils.formatPercent(null)).toBe('N/A');
		expect(evalUtils.formatPercent(undefined)).toBe('N/A');
		expect(evalUtils.formatPercent(NaN)).toBe('N/A');
		expect(evalUtils.formatPercent(Infinity)).toBe('N/A');

		expect(evalUtils.formatDecimal(1.2345)).toBe('1.23');
		expect(evalUtils.formatDecimal(1.2345, 0, ' ms')).toBe('1 ms');
		expect(evalUtils.formatDecimal(0, 2, '%')).toBe('0.00%');
		expect(evalUtils.formatDecimal(-1.2)).toBe('-1.20');
		expect(evalUtils.formatDecimal(null)).toBe('N/A');
		expect(evalUtils.formatDecimal(undefined)).toBe('N/A');
		expect(evalUtils.formatDecimal(NaN)).toBe('N/A');
		expect(evalUtils.formatDecimal(Infinity)).toBe('N/A');
	});

	test('finiteMetricNumber and metricCount enforce finite and safe integer bounds', () => {
		expect(evalUtils.finiteMetricNumber(0)).toBe(0);
		expect(evalUtils.finiteMetricNumber(-1.5)).toBe(-1.5);
		expect(evalUtils.finiteMetricNumber(NaN)).toBeNull();
		expect(evalUtils.finiteMetricNumber(Infinity)).toBeNull();
		expect(evalUtils.finiteMetricNumber(null)).toBeNull();
		expect(evalUtils.finiteMetricNumber(undefined)).toBeNull();
		expect(evalUtils.finiteMetricNumber('2')).toBeNull();
		expect(evalUtils.finiteMetricNumber(true)).toBeNull();

		expect(evalUtils.metricCount(0)).toBe(0);
		expect(evalUtils.metricCount(57)).toBe(57);
		expect(evalUtils.metricCount(-1)).toBeNull();
		expect(evalUtils.metricCount(1.5)).toBeNull();
		expect(evalUtils.metricCount(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
		expect(evalUtils.metricCount(NaN)).toBeNull();
		expect(evalUtils.metricCount('2')).toBeNull();
	});

	test('emptyDrillDownState returns a fresh default state each call', () => {
		const first = evalUtils.emptyDrillDownState();
		const second = evalUtils.emptyDrillDownState();
		expect(first).toEqual({
			open: false,
			metric: '',
			stage: '',
			currentValue: 0,
			records: [],
			historicalData: []
		});
		expect(second).toEqual(first);
		expect(first).not.toBe(second);
		expect(first.records).not.toBe(second.records);
		expect(first.historicalData).not.toBe(second.historicalData);
	});
});

test.describe('api.ts request construction', () => {
	test('chatFetchRequest builds the POST request and ignores the url argument', () => {
		const request = chatFetchRequest('hello', 'http://localhost:8000/chat');
		expect(request).toEqual({
			method: 'POST',
			credentials: 'include',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'text/event-stream'
			},
			body: '{"message":"hello"}'
		});
		expect(chatFetchRequest('', 'https://ignored.example/chat')).toEqual({
			method: 'POST',
			credentials: 'include',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'text/event-stream'
			},
			body: '{"message":""}'
		});

		const tricky = 'line 1\n"quoted" \\ backslash 你好';
		const trickyRequest = chatFetchRequest(tricky, 'http://x/chat');
		expect(JSON.parse(String(trickyRequest.body))).toEqual({ message: tricky });
	});

	test('getApiBaseUrl and chatStreamUrl fall back without VITE_API_URL', async () => {
		await withApiModule(undefined, (api) => {
			expect(api.getApiBaseUrl()).toBe('');
			expect(api.chatStreamUrl(false)).toBe('http://localhost/chat');
			expect(api.chatStreamUrl(true)).toBe('http://localhost/chat?include_pipeline=true');
		});

		await withApiModule(undefined, (api) => {
			withWindow({ hostname: 'localhost', origin: 'http://localhost:4173' }, () => {
				expect(api.getApiBaseUrl()).toBe('http://localhost:8000');
				expect(api.chatStreamUrl(false)).toBe('http://localhost:8000/chat');
				expect(api.chatStreamUrl(true)).toBe('http://localhost:8000/chat?include_pipeline=true');
			});
			withWindow({ hostname: '127.0.0.1', origin: 'http://127.0.0.1:4173' }, () => {
				expect(api.getApiBaseUrl()).toBe('http://localhost:8000');
			});
			withWindow({ hostname: 'example.com', origin: 'https://app.example.com' }, () => {
				expect(api.getApiBaseUrl()).toBe('');
			});
		});

		await withApiModule(undefined, (api) => {
			withWindow({ hostname: 'example.com', origin: 'https://app.example.com' }, () => {
				expect(api.getApiBaseUrl()).toBe('');
				expect(api.chatStreamUrl(false)).toBe('https://app.example.com/chat');
				expect(api.chatStreamUrl(true)).toBe('https://app.example.com/chat?include_pipeline=true');
			});
		});
	});

	test('getApiBaseUrl and chatStreamUrl use a configured VITE_API_URL', async () => {
		await withApiModule(' https://api.example.com/// ', (api) => {
			expect(api.getApiBaseUrl()).toBe('https://api.example.com');
			expect(api.chatStreamUrl(false)).toBe('https://api.example.com/chat');
			expect(api.chatStreamUrl(true)).toBe('https://api.example.com/chat?include_pipeline=true');
		});

		await withApiModule('/private/api/', (api) => {
			withWindow({ hostname: 'example.com', origin: 'https://app.example.com' }, () => {
				expect(api.getApiBaseUrl()).toBe('/private/api');
				expect(api.chatStreamUrl(true)).toBe(
					'https://app.example.com/private/api/chat?include_pipeline=true'
				);
			});
		});

		await withApiModule('ftp://api.example.com', (api) => {
			expect(api.getApiBaseUrl()).toBe('');
			withWindow({ hostname: 'localhost', origin: 'http://localhost:4173' }, () => {
				expect(api.getApiBaseUrl()).toBe('http://localhost:8000');
			});
			withWindow({ hostname: 'example.com', origin: 'https://app.example.com' }, () => {
				expect(api.getApiBaseUrl()).toBe('');
			});
		});
	});
});
