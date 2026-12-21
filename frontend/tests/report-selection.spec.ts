import { test, expect, type Page } from '@playwright/test';
import { isUnauthorized } from '../src/lib/utils/api';
import { denyUnmockedRequests, mockResearchApi } from './helpers';
import {
	DEFAULT_REPORT_ID,
	SECOND_REPORT_ID,
	UNSUPPORTED_REPORT_ID,
	experimentListFixture,
	experimentReportFixture,
	featureExperimentReportFixture,
	unsupportedExperimentReport
} from './fixtures';
import {
	chooseReport,
	createReportSelectionController,
	reportUrl,
	requestedReportFromUrl
} from '../src/lib/utils/report-selection';
import type {
	ReportMessages,
	ReportSelectionSnapshot
} from '../src/lib/utils/report-selection';

const messages: ReportMessages = {
	detailErrorFallback: 'detail fallback',
	listErrorFallback: 'list fallback',
	notices: {
		unauthorized: {
			title: 'unauthorized title',
			body: 'unauthorized body',
			link: { href: '/ask', label: 'Back to Ask' }
		},
		missing: {
			title: 'missing title',
			body: ({ selectedReportId }) =>
				selectedReportId ? `${selectedReportId} is missing` : 'nothing available',
			link: { href: '/eval', label: 'Open legacy evaluation diagnostics' }
		},
		unsupported: {
			title: 'unsupported title',
			body: 'unsupported body',
			link: { href: '/eval', label: 'Inspect raw diagnostics' }
		},
		error: {
			title: 'error title',
			body: ({ errorMessage }) => errorMessage || 'safe fallback',
			link: null
		}
	}
};

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function until(predicate: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 50; attempt += 1) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
	throw new Error('condition was not met');
}

interface HarnessOptions {
	list?: () => Promise<unknown>;
	detail?: (id: string) => Promise<unknown>;
	getReports?: (list: unknown) => { id: string }[];
	preferredId?: string;
	project?: (report: unknown) => { supported: boolean; view: unknown };
	classifyError?: (error: unknown) => 'unauthorized' | 'error';
	messages?: ReportMessages;
}

function harness(options: HarnessOptions = {}) {
	const requestedDetails: string[] = [];
	const selectedIds: string[] = [];
	const snapshots: ReportSelectionSnapshot[] = [];
	const detail = options.detail ?? (async (id: string) => ({ id }));
	const controller = createReportSelectionController({
		list: options.list ?? (async () => ({ reports: [] })),
		detail: async (id: string) => {
			requestedDetails.push(id);
			return detail(id);
		},
		getReports:
			options.getReports ??
			((payload) => ((payload as { reports?: { id: string }[] })?.reports ?? [])),
		preferredId: options.preferredId ?? 'preferred',
		project: options.project ?? ((report) => ({ supported: true, view: report })),
		classifyError:
			options.classifyError ??
			((error) => (isUnauthorized(error) ? 'unauthorized' : 'error')),
		messages: options.messages ?? messages,
		onState: (snapshot) => snapshots.push(snapshot),
		onReportSelected: (reportId) => selectedIds.push(reportId)
	});
	return { controller, requestedDetails, selectedIds, snapshots };
}

test.describe('report URL helpers', () => {
	test('requestedReportFromUrl returns only valid report identifiers', () => {
		expect(requestedReportFromUrl('?report=medical_semantic_chunking_exp')).toBe(
			'medical_semantic_chunking_exp'
		);
		expect(requestedReportFromUrl('?tab=quality&report=second_report')).toBe('second_report');
		expect(requestedReportFromUrl('?report=a.b-c_d')).toBe('a.b-c_d');
		expect(requestedReportFromUrl('?report=-leading-dash')).toBe('-leading-dash');
		expect(requestedReportFromUrl('?report[]=a')).toBeNull();
		expect(requestedReportFromUrl('?report=bad%20id')).toBeNull();
		expect(requestedReportFromUrl('?report=.hidden')).toBeNull();
		expect(requestedReportFromUrl('?report=.')).toBeNull();
		expect(requestedReportFromUrl('?report=..')).toBeNull();
		expect(requestedReportFromUrl('?report=')).toBeNull();
		expect(requestedReportFromUrl('?report=a/b')).toBeNull();
		expect(requestedReportFromUrl('?tab=quality')).toBeNull();
		expect(requestedReportFromUrl('')).toBeNull();
	});

	test('reportUrl sets report while preserving other query parameters', () => {
		expect(reportUrl('/research/evaluations', 'medical_semantic_chunking_exp')).toBe(
			'/research/evaluations?report=medical_semantic_chunking_exp'
		);
		expect(reportUrl('/research/evaluations?tab=quality&limit=2', 'second_report')).toBe(
			'/research/evaluations?tab=quality&limit=2&report=second_report'
		);
		expect(
			reportUrl('/research/evaluations?tab=quality&report=old&limit=2', 'second_report')
		).toBe('/research/evaluations?tab=quality&report=second_report&limit=2');
		expect(reportUrl('/research/evaluations?report=old', null)).toBe('/research/evaluations');
		expect(reportUrl('/research/evaluations?tab=quality&report=old', null)).toBe(
			'/research/evaluations?tab=quality'
		);
	});

	test('reportUrl round-trips through requestedReportFromUrl without dropping other params', () => {
		const url = reportUrl('/research/evaluations?tab=quality&case=1', 'second_report');
		const parsed = new URL(url, 'http://localhost');
		expect(parsed.pathname).toBe('/research/evaluations');
		expect(parsed.searchParams.get('tab')).toBe('quality');
		expect(parsed.searchParams.get('case')).toBe('1');
		expect(requestedReportFromUrl(parsed.search)).toBe('second_report');
	});
});

test.describe('chooseReport', () => {
	test('prefers a present requested report over the preferred one', () => {
		expect(chooseReport(['first', 'preferred', 'requested'], 'requested', 'preferred')).toBe(
			'requested'
		);
	});

	test('does not substitute a fallback when an explicitly requested report is missing', () => {
		expect(chooseReport(['first', 'preferred'], 'missing', 'preferred')).toBeNull();
		expect(chooseReport(['first'], 'missing', 'first')).toBeNull();
		expect(chooseReport([], 'missing', 'preferred')).toBeNull();
	});

	test('uses the preferred report, then the first report, then null', () => {
		expect(chooseReport(['first', 'preferred'], null, 'preferred')).toBe('preferred');
		expect(chooseReport(['first', 'second'], null, 'preferred')).toBe('first');
		expect(chooseReport([], null, 'preferred')).toBeNull();
	});
});

test.describe('createReportSelectionController', () => {
	test('loads a requested report and exposes the selected view', async () => {
		const listPayload = {
			reports: [{ id: 'first' }, { id: 'preferred' }, { id: 'requested' }]
		};
		const reportPayload = { id: 'requested', name: 'Requested' };
		const { controller, requestedDetails, selectedIds, snapshots } = harness({
			list: async () => listPayload,
			detail: async () => reportPayload
		});

		await controller.loadPage('requested');

		expect(requestedDetails).toEqual(['requested']);
		expect(selectedIds).toEqual(['requested']);
		expect(snapshots.at(-1)).toEqual({
			loadState: 'available',
			errorMessage: '',
			selectedReportId: 'requested',
			list: listPayload,
			report: reportPayload,
			view: reportPayload,
			availableIds: ['first', 'preferred', 'requested'],
			notice: null
		});
	});

	test('selects the preferred report and then the first available report', async () => {
		const preferred = harness({
			list: async () => ({ reports: [{ id: 'first' }, { id: 'preferred' }] })
		});
		await preferred.controller.loadPage(null);
		expect(preferred.requestedDetails).toEqual(['preferred']);
		expect(preferred.selectedIds).toEqual(['preferred']);
		expect(preferred.controller.getSnapshot().selectedReportId).toBe('preferred');

		const first = harness({
			list: async () => ({ reports: [{ id: 'first' }, { id: 'other' }] })
		});
		await first.controller.loadPage(null);
		expect(first.requestedDetails).toEqual(['first']);
		expect(first.selectedIds).toEqual(['first']);
		expect(first.controller.getSnapshot().selectedReportId).toBe('first');
	});

	test('reports missing when no available reports exist', async () => {
		const { controller, requestedDetails, selectedIds } = harness({
			list: async () => ({ reports: [] })
		});

		await controller.loadPage(null);

		expect(requestedDetails).toEqual([]);
		expect(selectedIds).toEqual([]);
		expect(controller.getSnapshot()).toMatchObject({
			loadState: 'missing',
			selectedReportId: '',
			report: null,
			view: null,
			availableIds: [],
			notice: {
				state: 'missing',
				title: 'missing title',
				body: 'nothing available',
				link: { href: '/eval', label: 'Open legacy evaluation diagnostics' }
			}
		});
	});

	test('missing requested report does not fall back or call detail', async () => {
		const { controller, requestedDetails, selectedIds } = harness({
			list: async () => ({ reports: [{ id: 'first' }, { id: 'preferred' }] })
		});

		await controller.loadPage('missing');

		expect(requestedDetails).toEqual([]);
		expect(selectedIds).toEqual([]);
		expect(controller.getSnapshot()).toMatchObject({
			loadState: 'missing',
			selectedReportId: 'missing',
			report: null,
			view: null,
			notice: {
				state: 'missing',
				title: 'missing title',
				body: 'missing is missing',
				link: { href: '/eval', label: 'Open legacy evaluation diagnostics' }
			}
		});
	});

	test('unsupported archive keeps the unsupported notice and no report view', async () => {
		const { controller } = harness({
			list: async () => ({ reports: [{ id: 'unsupported' }] }),
			project: () => ({ supported: false, view: { ignored: true } })
		});

		await controller.loadPage('unsupported');

		expect(controller.getSnapshot()).toMatchObject({
			loadState: 'unsupported',
			selectedReportId: 'unsupported',
			report: null,
			view: null,
			notice: {
				state: 'unsupported',
				title: 'unsupported title',
				body: 'unsupported body',
				link: { href: '/eval', label: 'Inspect raw diagnostics' }
			}
		});
	});

	test('stale late detail response cannot replace the newer selection', async () => {
		const listReady = deferred<unknown>();
		const firstDetail = deferred<unknown>();
		const secondDetail = deferred<unknown>();
		const { controller, requestedDetails, selectedIds } = harness({
			list: () => listReady.promise,
			detail: (id) => (id === 'first' ? firstDetail.promise : secondDetail.promise)
		});

		const loadPage = controller.loadPage(null);
		listReady.resolve({ reports: [{ id: 'first' }, { id: 'second' }] });
		await until(() => requestedDetails.includes('first'));

		controller.selectReport('second');
		expect(requestedDetails).toEqual(['first', 'second']);
		secondDetail.resolve({ id: 'second' });
		await until(
			() =>
				controller.getSnapshot().loadState === 'available' &&
				(controller.getSnapshot().report as { id?: string } | null)?.id === 'second'
		);

		firstDetail.resolve({ id: 'first' });
		await loadPage;

		const snapshot = controller.getSnapshot();
		expect(snapshot.loadState).toBe('available');
		expect(snapshot.selectedReportId).toBe('second');
		expect(snapshot.report).toEqual({ id: 'second' });
		expect(snapshot.errorMessage).toBe('');
		expect(selectedIds).toEqual(['first', 'second']);
	});

	test('stale late detail failure cannot overwrite the newer selection', async () => {
		const listReady = deferred<unknown>();
		const firstDetail = deferred<unknown>();
		const secondDetail = deferred<unknown>();
		const { controller, requestedDetails } = harness({
			list: () => listReady.promise,
			detail: (id) => (id === 'first' ? firstDetail.promise : secondDetail.promise)
		});

		const loadPage = controller.loadPage(null);
		listReady.resolve({ reports: [{ id: 'first' }, { id: 'second' }] });
		await until(() => requestedDetails.includes('first'));

		controller.selectReport('second');
		secondDetail.resolve({ id: 'second' });
		await until(
			() => controller.getSnapshot().loadState === 'available'
		);

		firstDetail.reject(new Error('401 stale failure'));
		await loadPage;

		const snapshot = controller.getSnapshot();
		expect(snapshot.loadState).toBe('available');
		expect(snapshot.selectedReportId).toBe('second');
		expect(snapshot.errorMessage).toBe('');
		expect(snapshot.report).toEqual({ id: 'second' });
	});

	test('selectReport ignores ids that are not in the available list', async () => {
		const { controller, requestedDetails, selectedIds } = harness({
			list: async () => ({ reports: [{ id: 'first' }] })
		});
		await controller.loadPage(null);
		requestedDetails.length = 0;
		selectedIds.length = 0;

		controller.selectReport('unknown');

		expect(requestedDetails).toEqual([]);
		expect(selectedIds).toEqual([]);
		expect(controller.getSnapshot().selectedReportId).toBe('first');
	});

	test('classifies unauthorized and error failures with route fallback messages', async () => {
		const unauthorized = harness({
			list: async () => {
				throw new Error('Missing X-API-Key header');
			}
		});
		await unauthorized.controller.loadPage(null);
		expect(unauthorized.controller.getSnapshot()).toMatchObject({
			loadState: 'unauthorized',
			errorMessage: 'Missing X-API-Key header',
			report: null,
			notice: {
				state: 'unauthorized',
				title: 'unauthorized title',
				body: 'unauthorized body',
				link: { href: '/ask', label: 'Back to Ask' }
			}
		});

		const fallback = harness({
			list: async () => {
				throw '401';
			}
		});
		await fallback.controller.loadPage(null);
		expect(fallback.controller.getSnapshot()).toMatchObject({
			loadState: 'error',
			errorMessage: 'list fallback',
			notice: {
				state: 'error',
				title: 'error title',
				body: 'list fallback',
				link: null
			}
		});

		const detailFailure = harness({
			list: async () => ({ reports: [{ id: 'first' }] }),
			detail: async () => {
				throw new Error('');
			}
		});
		await detailFailure.controller.loadPage(null);
		expect(detailFailure.controller.getSnapshot()).toMatchObject({
			loadState: 'error',
			errorMessage: '',
			notice: {
				state: 'error',
				title: 'error title',
				body: 'safe fallback',
				link: null
			}
		});
	});

	test('uses the route-specific notice copy and link passed in messages', async () => {
		const otherMessages: ReportMessages = {
			...messages,
			notices: {
				...messages.notices,
				missing: {
					title: 'feature missing',
					body: () => 'feature empty',
					link: { href: '/experiments', label: 'Open the config explorer' }
				}
			}
		};
		const { controller } = harness({
			list: async () => ({ reports: [] }),
			messages: otherMessages
		});
		await controller.loadPage(null);
		expect(controller.getSnapshot().notice).toEqual({
			state: 'missing',
			title: 'feature missing',
			body: 'feature empty',
			link: { href: '/experiments', label: 'Open the config explorer' }
		});
	});
});

async function mockFeatureReports(
	page: Page,
	options: { defaultDelayMs?: number } = {}
): Promise<string[]> {
	const requested: string[] = [];
	await denyUnmockedRequests(page);
	await mockResearchApi(page, {
		experiments: {
			status: 200,
			body: experimentListFixture([DEFAULT_REPORT_ID, SECOND_REPORT_ID, UNSUPPORTED_REPORT_ID])
		},
		reports: {
			[DEFAULT_REPORT_ID]: {
				status: 200,
				body: featureExperimentReportFixture(),
				delayMs: options.defaultDelayMs ?? 0
			},
			[SECOND_REPORT_ID]: {
				status: 200,
				body: experimentReportFixture(SECOND_REPORT_ID)
			},
			[UNSUPPORTED_REPORT_ID]: {
				status: 200,
				body: unsupportedExperimentReport(UNSUPPORTED_REPORT_ID)
			}
		},
		onReportRequest: (reportId) => requested.push(reportId)
	});
	return requested;
}

test.describe('features page report selection', () => {
	test('explicit report selection loads that report, not the preferred default', async ({
		page
	}) => {
		const requested = await mockFeatureReports(page);
		await page.goto(`/research/features?report=${SECOND_REPORT_ID}`);

		await expect(page.locator('.report-banner h2')).toHaveText(SECOND_REPORT_ID);
		await expect(page).toHaveURL(new RegExp(`report=${SECOND_REPORT_ID}`));
		expect(requested).toEqual([SECOND_REPORT_ID]);
	});

	test('unsupported archive keeps raw experiment data reachable', async ({ page }) => {
		await mockFeatureReports(page);
		await page.goto(`/research/features?report=${UNSUPPORTED_REPORT_ID}`);

		await expect(page.getByRole('heading', { name: 'Unsupported archive schema' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Inspect raw experiment data' })).toHaveAttribute(
			'href',
			'/experiments'
		);
	});

	test('stale late feature report response cannot replace the new selection', async ({ page }) => {
		await mockFeatureReports(page, { defaultDelayMs: 600 });
		await page.goto(`/research/features?report=${DEFAULT_REPORT_ID}`);
		await expect(page.locator('#feature-report-select')).toBeVisible();

		await page.locator('#feature-report-select').selectOption(SECOND_REPORT_ID);
		await expect(page.locator('.report-banner h2')).toHaveText(SECOND_REPORT_ID);
		await page.waitForTimeout(800);
		await expect(page.locator('.report-banner h2')).toHaveText(SECOND_REPORT_ID);
	});
});
