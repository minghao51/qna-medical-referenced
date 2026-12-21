import type { CatalogAvailability, ResearchCatalogEntry } from '../types';
import { formatCount } from './format';

export function formatCatalogQuantity(entry: ResearchCatalogEntry): string {
	if (entry.kind === 'retrieval_index') return 'Live inventory reference';
	if (entry.record_count === null) return 'Count unavailable';
	const unit =
		entry.record_unit === 'question'
			? 'questions'
			: entry.record_unit === 'conversation'
				? 'conversations'
				: entry.record_unit === 'case'
					? 'cases'
					: entry.record_unit === 'row'
						? 'rows'
						: 'chunks';
	const turns = entry.turn_count !== null ? ` · ${formatCount(entry.turn_count, 'N/A')} turns` : '';
	return `${formatCount(entry.record_count, 'N/A')} ${unit}${turns}`;
}

export function formatRecordUnit(entry: ResearchCatalogEntry): string {
	if (!entry.record_count || entry.record_count === 1) return entry.record_unit;
	if (entry.record_unit === 'conversation') return 'conversations';
	if (entry.record_unit === 'question') return 'questions';
	if (entry.record_unit === 'case') return 'cases';
	if (entry.record_unit === 'row') return 'rows';
	return 'chunks';
}

export function getSortedCountEntries(
	counts: Record<string, number> | null | undefined
): Array<[string, number]> {
	return Object.entries(counts ?? {}).sort(([, a], [, b]) => b - a);
}

export function getSplitBarPercent(
	value: number,
	splitCounts: Record<string, number> | null | undefined
): number {
	const counts = Object.values(splitCounts ?? {});
	const max = counts.length ? Math.max(...counts) : 0;
	return max > 0 ? Math.max(4, (value / max) * 100) : 0;
}

export function parseCaseOrdinal(search: string): number | null {
	const raw = new URLSearchParams(search).get('case');
	if (raw === null || !/^\d+$/.test(raw)) return null;
	const value = Number(raw);
	return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function getCatalogAvailabilityCopy(availability: CatalogAvailability): string {
	switch (availability) {
		case 'available':
			return 'Current source bytes read successfully.';
		case 'inventory_reference':
			return 'Live inventory is served by the existing document API; no second index client is opened.';
		case 'missing':
			return 'The known source file is absent. The catalog does not create it or substitute another artifact.';
		case 'malformed':
			return 'The known source exists but does not match its approved shape.';
		case 'unsupported':
			return 'The known source exceeds an approved bound or cannot be projected safely.';
	}
}

export function formatRawReviewStatus(value: string | null): string {
	return value ?? 'absent in raw row';
}

export function getReviewAuthorityLabel(authority: string | null | undefined): string {
	return authority === 'manifest_declared_not_authenticated'
		? 'manifest-declared, not authenticated'
		: 'not assessed';
}

export function formatCatalogStateLabel(entry: ResearchCatalogEntry): string {
	if (entry.availability === 'inventory_reference') return 'Inventory reference';
	return entry.availability;
}
