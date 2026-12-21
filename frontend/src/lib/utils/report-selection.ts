import { createRequestSequence } from './client-resource';

const REPORT_ID_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

export type ReportLoadState =
	| 'loading'
	| 'available'
	| 'missing'
	| 'unsupported'
	| 'unauthorized'
	| 'error';

export type LoadFailure = 'unauthorized' | 'error';

export type ReportNoticeState = Exclude<ReportLoadState, 'loading' | 'available'>;

export interface ReportNoticeLink {
	href: string;
	label: string;
}

export interface ReportNoticeContext {
	selectedReportId: string;
	errorMessage: string;
}

export type ReportNoticeBody = string | ((context: ReportNoticeContext) => string);

export interface ReportNoticeCopy {
	title: string;
	body: ReportNoticeBody;
	link: ReportNoticeLink | null;
}

export interface ReportMessages {
	detailErrorFallback: string;
	listErrorFallback: string;
	notices: Record<ReportNoticeState, ReportNoticeCopy>;
}

export interface ReportNotice {
	state: ReportNoticeState;
	title: string;
	body: string;
	link: ReportNoticeLink | null;
}

export interface ReportSelectionSnapshot {
	loadState: ReportLoadState;
	errorMessage: string;
	selectedReportId: string;
	list: unknown | null;
	report: unknown | null;
	view: unknown | null;
	availableIds: readonly string[];
	notice: ReportNotice | null;
}

export interface ReportSelectionControllerDeps {
	list(): Promise<unknown>;
	detail(id: string): Promise<unknown>;
	getReports(list: unknown): { id: string }[];
	preferredId: string;
	project(report: unknown): { supported: boolean; view: unknown };
	classifyError(error: unknown): LoadFailure;
	messages: ReportMessages;
	onState?(snapshot: ReportSelectionSnapshot): void;
	onReportSelected?(reportId: string): void;
}

export interface ReportSelectionController {
	loadPage(requestedId?: string | null): Promise<void>;
	loadReport(reportId: string): Promise<void>;
	selectReport(reportId: string): void;
	getSnapshot(): ReportSelectionSnapshot;
}

export function requestedReportFromUrl(search: string): string | null {
	const requested = new URLSearchParams(search).get('report');
	return requested && REPORT_ID_PATTERN.test(requested) && requested !== '.' && requested !== '..'
		? requested
		: null;
}

export function reportUrl(currentPathAndSearch: string, reportId: string | null): string {
	const hashIndex = currentPathAndSearch.indexOf('#');
	const beforeHash =
		hashIndex === -1 ? currentPathAndSearch : currentPathAndSearch.slice(0, hashIndex);
	const hash = hashIndex === -1 ? '' : currentPathAndSearch.slice(hashIndex);
	const queryIndex = beforeHash.indexOf('?');
	const pathname = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
	const search = queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1);
	const params = new URLSearchParams(search);
	if (reportId === null) params.delete('report');
	else params.set('report', reportId);
	const query = params.toString();
	return `${pathname}${query ? `?${query}` : ''}${hash}`;
}

export function chooseReport(
	availableIds: readonly string[],
	requestedId: string | null,
	preferredId: string
): string | null {
	if (requestedId !== null) {
		return availableIds.includes(requestedId) ? requestedId : null;
	}
	if (availableIds.includes(preferredId)) return preferredId;
	return availableIds[0] ?? null;
}

function noticeFor(
	state: ReportNoticeState,
	messages: ReportMessages,
	context: ReportNoticeContext
): ReportNotice {
	const copy = messages.notices[state];
	return {
		state,
		title: copy.title,
		body: typeof copy.body === 'function' ? copy.body(context) : copy.body,
		link: copy.link ? { ...copy.link } : null
	};
}

export function createReportSelectionController(
	deps: ReportSelectionControllerDeps
): ReportSelectionController {
	const sequence = createRequestSequence();
	let loadState: ReportLoadState = 'loading';
	let errorMessage = '';
	let selectedReportId = '';
	let list: unknown | null = null;
	let report: unknown | null = null;
	let view: unknown | null = null;
	let availableIds: readonly string[] = [];

	function getSnapshot(): ReportSelectionSnapshot {
		const noticeState =
			loadState === 'loading' || loadState === 'available' ? null : loadState;
		return {
			loadState,
			errorMessage,
			selectedReportId,
			list,
			report,
			view,
			availableIds,
			notice:
				noticeState === null
					? null
					: noticeFor(noticeState, deps.messages, { selectedReportId, errorMessage })
		};
	}

	function emit(): void {
		deps.onState?.(getSnapshot());
	}

	function fail(error: unknown, fallback: string): void {
		const message = error instanceof Error ? error.message : fallback;
		errorMessage = message;
		loadState = deps.classifyError(error instanceof Error ? error : new Error(message));
		emit();
	}

	async function loadReport(reportId: string): Promise<void> {
		const token = sequence.next();
		loadState = 'loading';
		errorMessage = '';
		report = null;
		view = null;
		emit();
		try {
			const payload = await deps.detail(reportId);
			if (!sequence.isCurrent(token)) return;
			const projected = deps.project(payload);
			if (!projected.supported) {
				loadState = 'unsupported';
				emit();
				return;
			}
			report = payload;
			view = projected.view;
			loadState = 'available';
			emit();
		} catch (error) {
			if (!sequence.isCurrent(token)) return;
			fail(error, deps.messages.detailErrorFallback);
		}
	}

	async function loadPage(requestedId: string | null = null): Promise<void> {
		loadState = 'loading';
		errorMessage = '';
		emit();
		try {
			const payload = await deps.list();
			list = payload;
			const reports = deps.getReports(payload);
			availableIds = reports.map((item) => item.id);
			if (availableIds.length === 0) {
				loadState = 'missing';
				emit();
				return;
			}
			const chosen = chooseReport(availableIds, requestedId, deps.preferredId);
			if (chosen === null) {
				selectedReportId = requestedId ?? '';
				loadState = 'missing';
				emit();
				return;
			}
			selectedReportId = chosen;
			deps.onReportSelected?.(chosen);
			await loadReport(chosen);
		} catch (error) {
			fail(error, deps.messages.listErrorFallback);
		}
	}

	function selectReport(reportId: string): void {
		if (!availableIds.includes(reportId)) return;
		selectedReportId = reportId;
		deps.onReportSelected?.(reportId);
		void loadReport(reportId);
	}

	return {
		loadPage,
		loadReport,
		selectReport,
		getSnapshot
	};
}
