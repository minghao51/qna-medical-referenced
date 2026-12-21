export interface EvidenceQueryState {
	filterType: string;
	offset: number;
}

export interface EvidencePageRange {
	start: number;
	end: number;
}

export interface EvidenceFacetCounts {
	entries: Array<[string, number]>;
	all: number | null;
}

export type EvidenceDisplayNameField =
	| 'display_label'
	| 'canonical_label'
	| 'logical_name'
	| 'source'
	| 'id';

export interface EvidenceNameSource {
	display_label?: string | null;
	canonical_label?: string | null;
	logical_name?: string | null;
	source?: string | null;
	id?: string | null;
}

interface EvidenceDisplayNameCommonOptions {
	match: 'truthy' | 'nullish';
	fallback: string;
}

export type EvidenceDisplayNameOptions =
	| (EvidenceDisplayNameCommonOptions & {
			fields: readonly Exclude<EvidenceDisplayNameField, 'id'>[];
	  })
	| (EvidenceDisplayNameCommonOptions & {
			fields: readonly EvidenceDisplayNameField[];
			idPrefixLength: number;
	  });

export interface EvidenceLocationSource {
	source_type?: string | null;
	page?: number | null;
}

export function parseEvidenceQuery(search: string): EvidenceQueryState {
	const params = new URLSearchParams(search);
	const filterType = params.get('source_type')?.trim() ?? '';
	const requestedOffset = Number(params.get('offset') ?? '0');
	return {
		filterType,
		offset:
			Number.isSafeInteger(requestedOffset) && requestedOffset >= 0 ? requestedOffset : 0
	};
}

export function serializeEvidenceQuery(state: EvidenceQueryState): string {
	const params = new URLSearchParams();
	if (state.filterType) params.set('source_type', state.filterType);
	if (state.offset > 0) params.set('offset', String(state.offset));
	const query = params.toString();
	return query ? `?${query}` : '';
}

export function getEvidencePageRange(
	offset: number,
	count: number,
	total: number,
	startWhenEmpty: number
): EvidencePageRange {
	return {
		start: total === 0 ? startWhenEmpty : offset + 1,
		end: Math.min(offset + count, total)
	};
}

export function getEvidenceFacetCounts(
	globalCounts: Record<string, number> | null | undefined,
	filterType: string,
	total: number
): EvidenceFacetCounts {
	const entries = Object.entries(globalCounts ?? {}).sort(
		(left, right) => right[1] - left[1]
	);
	const all = globalCounts
		? Object.values(globalCounts).reduce((sum, value) => sum + value, 0)
		: filterType
			? null
			: total;
	return { entries, all };
}

export function formatEvidenceKind(value: string | null | undefined, missing: string): string {
	return value == null ? missing : value.replaceAll('_', ' ');
}

export function getEvidenceDisplayName(
	source: EvidenceNameSource,
	options: EvidenceDisplayNameOptions
): string {
	for (const field of options.fields) {
		let raw: string | null | undefined;
		if (field === 'id') {
			const idPrefixLength = 'idPrefixLength' in options ? options.idPrefixLength : 0;
			raw = source.id?.slice(0, idPrefixLength);
		} else {
			raw = source[field];
		}
		const accepted = options.match === 'nullish' ? raw !== null && raw !== undefined : Boolean(raw);
		if (accepted) return raw as string;
	}
	return options.fallback;
}

export function getEvidenceLocation(
	source: EvidenceLocationSource,
	missing: string,
	options: { normalizePage?: boolean } = {}
): string {
	if (source.source_type !== 'pdf') return missing;
	const page = options.normalizePage === false ? source.page : source.page ?? null;
	return page !== null ? `PDF page ${page}` : missing;
}

export function getEvidenceSourceFile(item: { source?: string | null }): string {
	if (!item.source) return '';
	const parts = item.source.split('/');
	return parts[parts.length - 1] || item.source;
}
