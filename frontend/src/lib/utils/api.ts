import type { ApiErrorPayload, HealthResponse } from '$lib/types';

const LOCALHOST_NAMES = new Set(['localhost', '127.0.0.1']);

export function normalizeApiBase(value: string | null | undefined): string {
	const configured = (value ?? '').trim().replace(/\/+$/, '');
	if (!configured) return '';
	if (/^https?:\/\//i.test(configured) || configured.startsWith('/')) return configured;
	// Unsupported schemes and bare relative paths are not treated as an API origin.
	return '';
}

export function getApiBaseUrl(): string {
	const configured = normalizeApiBase(import.meta.env.VITE_API_URL);
	if (configured) return configured;

	if (typeof window === 'undefined') return '';

	if (LOCALHOST_NAMES.has(window.location.hostname)) return 'http://localhost:8000';

	return '';
}

/** Resolve a configured API base and path without assuming a browser origin exists. */
export function resolveApiUrl(base: string, path: string, origin: string): string {
	const normalized = normalizeApiBase(base);
	if (/^https?:\/\//i.test(normalized)) return `${normalized}${path}`;
	if (normalized.startsWith('/')) return `${origin}${normalized}${path}`;
	return `${origin}${path}`;
}

export class ApiError extends Error {
	readonly status: number | null;
	readonly detail: unknown;

	constructor(message: string, status: number | null = null, detail: unknown = null) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.detail = detail;
	}
}

async function parseApiErrorResponse(
	response: Response
): Promise<{ message: string; detail: unknown }> {
	let payload: ApiErrorPayload | null = null;
	try {
		payload = (await response.json()) as ApiErrorPayload;
	} catch {
		payload = null;
	}
	const detail =
		payload && typeof payload === 'object' && 'detail' in payload
			? (payload as { detail?: unknown }).detail ?? null
			: payload ?? null;

	if (response.status === 429) {
		const retryAfter = response.headers.get('Retry-After');
		return {
			message: retryAfter
				? `Rate limit exceeded. Retry in ${retryAfter}s.`
				: 'Rate limit exceeded. Please try again shortly.',
			detail
		};
	}

	return {
		message:
			payload?.detail || payload?.error?.code || `Request failed with status ${response.status}`,
		detail
	};
}

export async function parseApiError(response: Response): Promise<string> {
	return (await parseApiErrorResponse(response)).message;
}

export async function apiErrorFromResponse(response: Response): Promise<ApiError> {
	const { message, detail } = await parseApiErrorResponse(response);
	return new ApiError(message, response.status, detail);
}

/** Classify by the recorded message text; status-based classification is not used here. */
export function isUnauthorized(error: unknown): boolean {
	let message = '';
	if (error instanceof Error) message = error.message;
	else if (typeof error === 'string') message = error;
	else if (error && typeof error === 'object' && 'message' in error) {
		const candidate = (error as { message?: unknown }).message;
		if (typeof candidate === 'string') message = candidate;
	}
	return /401|x-api-key|missing .*key/i.test(message);
}

let _baseUrl: string | null = null;

function baseUrl(): string {
	if (!_baseUrl) _baseUrl = getApiBaseUrl();
	return _baseUrl;
}

async function request(url: string, init?: RequestInit, signal?: AbortSignal): Promise<Response> {
	const response = await fetch(url, {
		credentials: 'include',
		...init,
		...(signal ? { signal } : {})
	});
	if (!response.ok) {
		throw await apiErrorFromResponse(response);
	}
	return response;
}

async function requestJson<T>(url: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
	const response = await request(url, init, signal);
	return (await response.json()) as T;
}

async function apiFetch<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
	return requestJson<T>(`${baseUrl()}${path}`, init, signal);
}

export async function fetchHealthStatus(
	apiBaseUrl?: string,
	signal?: AbortSignal
): Promise<HealthResponse> {
	const base = apiBaseUrl || baseUrl();
	return requestJson<HealthResponse>(`${base}/health`, undefined, signal);
}

export async function getHistory(signal?: AbortSignal): Promise<{ history: unknown[] }> {
	return apiFetch<{ history: unknown[] }>('/history', undefined, signal);
}

export async function clearHistory(signal?: AbortSignal): Promise<void> {
	await request(`${baseUrl()}/history`, { method: 'DELETE' }, signal);
}

export function chatStreamUrl(includePipeline: boolean): string {
	const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
	const url = new URL(resolveApiUrl(baseUrl(), '/chat', origin));
	if (includePipeline) url.searchParams.append('include_pipeline', 'true');
	return url.toString();
}

export function chatFetchRequest(
	message: string,
	_url: string,
	signal?: AbortSignal
): RequestInit {
	return {
		method: 'POST',
		credentials: 'include',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'text/event-stream'
		},
		body: JSON.stringify({ message }),
		...(signal ? { signal } : {})
	};
}

export async function getConfig<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/config', undefined, signal);
}

export async function getDocuments<T>(
	params: {
		limit: number;
		offset: number;
		sourceType?: string;
	},
	signal?: AbortSignal
): Promise<T> {
	const qs = new URLSearchParams();
	qs.set('limit', String(params.limit));
	qs.set('offset', String(params.offset));
	if (params.sourceType) qs.set('source_type', params.sourceType);
	return apiFetch<T>(`/documents?${qs.toString()}`, undefined, signal);
}

export async function getDocument<T>(docId: string, signal?: AbortSignal): Promise<T> {
	return apiFetch<T>(`/documents/${encodeURIComponent(docId)}`, undefined, signal);
}

export async function getLatestEvaluation<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/evaluation/latest', undefined, signal);
}

export async function getEvaluationHistory<T>(
	limit: number = 20,
	signal?: AbortSignal
): Promise<T> {
	return apiFetch<T>(`/evaluation/history?limit=${limit}`, undefined, signal);
}

export async function getEvaluationRun<T>(runDir: string, signal?: AbortSignal): Promise<T> {
	return apiFetch<T>(`/evaluation/run/${encodeURIComponent(runDir)}`, undefined, signal);
}

export async function getAblationResults<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/evaluation/ablation', undefined, signal);
}

export async function getFullAblationResults<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/evaluation/ablation/full', undefined, signal);
}

export async function getEvaluationRuns<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/evaluation/runs', undefined, signal);
}

export async function getStepMetrics<T>(
	stage: string,
	runDir?: string,
	signal?: AbortSignal
): Promise<T> {
	const query = runDir ? `?run_dir=${encodeURIComponent(runDir)}` : '';
	return apiFetch<T>(`/evaluation/steps/${encodeURIComponent(stage)}${query}`, undefined, signal);
}

export async function getStepRecords<T>(
	stage: string,
	limit: number = 100,
	runDir?: string,
	signal?: AbortSignal
): Promise<T> {
	const params = new URLSearchParams({ limit: String(limit) });
	if (runDir) params.set('run_dir', runDir);
	return apiFetch<T>(
		`/evaluation/steps/${encodeURIComponent(stage)}/records?${params.toString()}`,
		undefined,
		signal
	);
}

export async function getL6Records<T>(
	limit: number = 100,
	runDir?: string,
	signal?: AbortSignal
): Promise<T> {
	const params = new URLSearchParams({ limit: String(limit) });
	if (runDir) params.set('run_dir', runDir);
	return apiFetch<T>(
		`/evaluation/l6/records?${params.toString()}`,
		undefined,
		signal
	);
}

export async function getAnswerQuality<T>(runDir: string, signal?: AbortSignal): Promise<T> {
	return apiFetch<T>(`/evaluation/answer-quality/${encodeURIComponent(runDir)}`, undefined, signal);
}

export async function getExperiments<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/experiments', undefined, signal);
}

export async function getExperimentResults<T>(
	experimentName: string,
	signal?: AbortSignal
): Promise<T> {
	return apiFetch<T>(
		`/experiments/${encodeURIComponent(experimentName)}/results`,
		undefined,
		signal
	);
}

export async function getExperimentConfig<T>(
	experimentName: string,
	signal?: AbortSignal
): Promise<T> {
	return apiFetch<T>(
		`/experiments/${encodeURIComponent(experimentName)}/config`,
		undefined,
		signal
	);
}

export async function getResearchDatasets<T>(signal?: AbortSignal): Promise<T> {
	return apiFetch<T>('/research-data/datasets', undefined, signal);
}

export async function getResearchDataset<T>(
	datasetId: string,
	signal?: AbortSignal
): Promise<T> {
	return apiFetch<T>(
		`/research-data/datasets/${encodeURIComponent(datasetId)}`,
		undefined,
		signal
	);
}

export async function getResearchDatasetCases<T>(
	datasetId: string,
	params: { revision: string; limit?: number; offset?: number },
	signal?: AbortSignal
): Promise<T> {
	const query = new URLSearchParams({
		revision: params.revision,
		limit: String(params.limit ?? 20),
		offset: String(params.offset ?? 0)
	});
	return apiFetch<T>(
		`/research-data/datasets/${encodeURIComponent(datasetId)}/cases?${query.toString()}`,
		undefined,
		signal
	);
}
