import { test, type Page, type Route } from '@playwright/test';
import {
	documentListResponse,
	evaluationHistoryFixture,
	evaluationLatestFixture,
	globalSourceTypeCounts,
	htmlDocumentDetail,
	htmlDocumentItem,
	pdfDocumentDetail,
	pdfDocumentItem
} from './fixtures';

export const BROWSER_API_URL = process.env.VITE_API_URL || 'http://localhost:8000';
export const API_URL = process.env.API_URL || BROWSER_API_URL;

export async function proxyBrowserApiRequests(page: Page): Promise<void> {
	if (API_URL === BROWSER_API_URL) return;

	const browserApiPrefix = `${new URL(BROWSER_API_URL).origin}/`;
	await page.route(`${browserApiPrefix}**`, async (route) => {
		const proxiedUrl = route.request().url().replace(new URL(BROWSER_API_URL).origin, API_URL);
		const response = await route.fetch({ url: proxiedUrl });
		await route.fulfill({ response });
	});
}

export interface StubResponse {
	status?: number;
	body?: unknown;
	contentType?: string;
	delayMs?: number;
}

export type StubHandler = (route: Route) => StubResponse | void | Promise<StubResponse | void>;
export type Stub = StubResponse | StubHandler;

function frontendOrigin(): string {
	const baseURL = test.info().project.use.baseURL;
	if (!baseURL) throw new Error('Playwright baseURL is required for API route stubs');
	return new URL(baseURL).origin;
}

function isFrontendDocument(route: Route): boolean {
	const request = route.request();
	return request.resourceType() === 'document' && new URL(request.url()).origin === frontendOrigin();
}

async function fulfillStub(route: Route, stub: Stub, defaultStatus = 200): Promise<void> {
	if (typeof stub === 'function') {
		const result = await stub(route);
		if (result) await fulfillStub(route, result, defaultStatus);
		return;
	}
	if (stub.delayMs && stub.delayMs > 0) {
		await new Promise((resolve) => setTimeout(resolve, stub.delayMs));
	}
	const status = stub.status ?? defaultStatus;
	if (status === 204) {
		await route.fulfill({ status });
		return;
	}
	const body = typeof stub.body === 'string' ? stub.body : JSON.stringify(stub.body ?? {});
	await route.fulfill({
		status,
		contentType: stub.contentType ?? 'application/json',
		body
	});
}

async function fulfillApiStub(route: Route, stub: Stub): Promise<void> {
	if (isFrontendDocument(route)) {
		await route.continue();
		return;
	}
	await fulfillStub(route, stub);
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Default-deny catch-all: only frontend documents and assets may reach a server.
 * Every API response must be stubbed by a route registered after this one.
 */
export async function denyUnmockedRequests(page: Page): Promise<void> {
	const origin = frontendOrigin();
	await page.route('**/*', async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (
			url.origin !== origin ||
			request.resourceType() === 'fetch' ||
			request.resourceType() === 'xhr'
		) {
			await route.abort();
		} else {
			await route.continue();
		}
	});
}

export function sseBody(frames: readonly unknown[]): string {
	return frames
		.map((frame) => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`)
		.join('');
}

export interface MockChatStreamOptions {
	frames: readonly unknown[];
	delay?: number;
	hold?: Promise<unknown>;
}

export async function mockChatStream(page: Page, options: MockChatStreamOptions): Promise<void> {
	const body = sseBody(options.frames);
	await page.route(/\/chat(?:\?.*)?$/, async (route) => {
		if (isFrontendDocument(route)) {
			await route.continue();
			return;
		}
		if (options.hold) await options.hold;
		if (options.delay && options.delay > 0) {
			await new Promise((resolve) => setTimeout(resolve, options.delay));
		}
		await route
			.fulfill({ status: 200, contentType: 'text/event-stream', body })
			.catch(() => undefined);
	});
}

export interface MockHistoryOptions {
	history?: unknown[];
	onDelete?: (route: Route) => void | Promise<void>;
}

export async function mockHistory(page: Page, options: MockHistoryOptions = {}): Promise<void> {
	await page.route(/\/history(?:\?.*)?$/, async (route) => {
		if (isFrontendDocument(route)) {
			await route.continue();
			return;
		}
		if (route.request().method() === 'DELETE') {
			if (options.onDelete) {
				await options.onDelete(route);
			} else {
				await route.fulfill({ status: 204, body: '' });
			}
			return;
		}
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ history: options.history ?? [] })
		});
	});
}

export async function mockHealth(
	page: Page,
	response: Stub = { status: 200, body: { status: 'healthy', ready: true } }
): Promise<void> {
	await page.route(/\/health$/, async (route) => {
		if (isFrontendDocument(route)) {
			await route.continue();
			return;
		}
		await fulfillStub(route, response);
	});
}

export interface MockEvaluationApiOptions {
	health?: Stub;
	latest?: Stub;
	history?: Stub;
	ablation?: Stub;
	fullAblation?: Stub;
	run?: Stub;
	onRunRequest?: () => void;
}

export async function mockEvaluationApi(
	page: Page,
	overrides: MockEvaluationApiOptions = {}
): Promise<void> {
	await mockHealth(
		page,
		overrides.health ?? { status: 200, body: { status: 'healthy', ready: true } }
	);
	await page.route(/\/evaluation\/latest$/, (route) =>
		fulfillApiStub(route, overrides.latest ?? { status: 200, body: evaluationLatestFixture() })
	);
	await page.route(/\/evaluation\/history(?:\?.*)?$/, (route) =>
		fulfillApiStub(
			route,
			overrides.history ?? { status: 200, body: evaluationHistoryFixture() }
		)
	);
	await page.route(/\/evaluation\/ablation$/, (route) =>
		fulfillApiStub(route, overrides.ablation ?? { status: 200, body: { ablation_runs: [] } })
	);
	await page.route(/\/evaluation\/ablation\/full$/, (route) =>
		fulfillApiStub(
			route,
			overrides.fullAblation ?? {
				status: 404,
				body: { detail: 'No evaluation runs found' }
			}
		)
	);
	await page.route(/\/evaluation\/run\/[^/?]+$/, async (route) => {
		if (isFrontendDocument(route)) {
			await route.continue();
			return;
		}
		overrides.onRunRequest?.();
		await fulfillStub(route, overrides.run ?? { status: 200, body: evaluationLatestFixture() });
	});
}

export interface MockResearchApiOptions {
	experiments?: Stub;
	reports?: Record<string, Stub>;
	onReportRequest?: (reportId: string) => void;
	configs?: Record<string, Stub>;
	catalog?: Stub;
	datasets?: Record<string, Stub> | Stub;
	cases?: Record<string, Stub> | Stub;
}

export interface MockResearchApiController {
	requestedReports: string[];
	detailCalls: () => number;
	caseCalls: () => number;
}

export async function mockResearchApi(
	page: Page,
	overrides: MockResearchApiOptions = {}
): Promise<MockResearchApiController> {
	const requestedReports: string[] = [];
	let detailCalls = 0;
	let caseCalls = 0;

	await page.route(/\/experiments$/, (route) =>
		fulfillApiStub(
			route,
			overrides.experiments ?? { status: 200, body: { configs: [], reports: [] } }
		)
	);

	for (const [reportId, stub] of Object.entries(overrides.reports ?? {})) {
		await page.route(
			new RegExp(`/experiments/${escapeRegExp(reportId)}/results$`),
			async (route) => {
				if (isFrontendDocument(route)) {
					await route.continue();
					return;
				}
				requestedReports.push(reportId);
				overrides.onReportRequest?.(reportId);
				await fulfillStub(route, stub);
			}
		);
	}

	for (const [experimentId, stub] of Object.entries(overrides.configs ?? {})) {
		await page.route(
			new RegExp(`/experiments/${escapeRegExp(experimentId)}/config$`),
			(route) => fulfillApiStub(route, stub)
		);
	}

	await page.route(/\/research-data\/datasets$/, (route) =>
		fulfillApiStub(
			route,
			overrides.catalog ?? { status: 200, body: { datasets: [], overlap: [] } }
		)
	);

	if (overrides.datasets) {
		if (typeof overrides.datasets === 'function') {
			const stub = overrides.datasets;
			await page.route(/\/research-data\/datasets\/[^/]+$/, async (route) => {
				if (isFrontendDocument(route)) {
					await route.continue();
					return;
				}
				detailCalls += 1;
				await fulfillStub(route, stub);
			});
		} else {
			for (const [datasetId, stub] of Object.entries(overrides.datasets)) {
				await page.route(
					new RegExp(`/research-data/datasets/${escapeRegExp(datasetId)}$`),
					async (route) => {
						if (isFrontendDocument(route)) {
							await route.continue();
							return;
						}
						detailCalls += 1;
						await fulfillStub(route, stub);
					}
				);
			}
		}
	}

	if (overrides.cases) {
		if (typeof overrides.cases === 'function') {
			const stub = overrides.cases;
			await page.route(/\/research-data\/datasets\/[^/]+\/cases(?:\?.*)?$/, async (route) => {
				if (isFrontendDocument(route)) {
					await route.continue();
					return;
				}
				caseCalls += 1;
				await fulfillStub(route, stub);
			});
		} else {
			for (const [datasetId, stub] of Object.entries(overrides.cases)) {
				await page.route(
					new RegExp(`/research-data/datasets/${escapeRegExp(datasetId)}/cases(?:\\?.*)?$`),
					async (route) => {
						if (isFrontendDocument(route)) {
							await route.continue();
							return;
						}
						caseCalls += 1;
						await fulfillStub(route, stub);
					}
				);
			}
		}
	}

	return {
		requestedReports,
		detailCalls: () => detailCalls,
		caseCalls: () => caseCalls
	};
}

export interface MockEvidenceApiOptions {
	documents?: Stub;
	documentDetails?: Record<string, Stub> | Stub;
}

export async function mockEvidenceApi(
	page: Page,
	overrides: MockEvidenceApiOptions = {}
): Promise<string[]> {
	const requests: string[] = [];

	const defaultDocuments: StubHandler = (route) => {
		const url = new URL(route.request().url());
		const sourceType = url.searchParams.get('source_type') ?? '';
		const filtered = sourceType === 'pdf';
		return {
			status: 200,
			body: documentListResponse({
				total: filtered ? 1306 : 2473,
				offset: Number(url.searchParams.get('offset') ?? 0),
				limit: Number(url.searchParams.get('limit') ?? 50),
				items: filtered ? [pdfDocumentItem()] : [pdfDocumentItem(), htmlDocumentItem()],
				source_type_counts: filtered ? { pdf: 1306 } : globalSourceTypeCounts()
			})
		};
	};

	await page.route(/\/documents\?.*$/, async (route) => {
		const request = route.request();
		if (request.resourceType() !== 'fetch' && request.resourceType() !== 'xhr') {
			await route.continue();
			return;
		}
		const url = new URL(request.url());
		requests.push(url.search);
		await fulfillStub(route, overrides.documents ?? defaultDocuments);
	});

	const detailStubs: Record<string, Stub> = {
		'pdf-1': { status: 200, body: pdfDocumentDetail() },
		'html-1': { status: 200, body: htmlDocumentDetail() },
		'missing-id': { status: 404, body: { detail: 'Document not found' } }
	};

	if (typeof overrides.documentDetails === 'function') {
		const stub = overrides.documentDetails;
		await page.route(/\/documents\/[^/?]+$/, (route) => fulfillApiStub(route, stub));
	} else {
		const detailMap = (overrides.documentDetails ?? {}) as Record<string, Stub>;
		for (const [documentId, stub] of Object.entries({ ...detailStubs, ...detailMap })) {
			await page.route(
				new RegExp(`/documents/${escapeRegExp(documentId)}$`),
				(route) => fulfillApiStub(route, stub)
			);
		}
	}

	return requests;
}
