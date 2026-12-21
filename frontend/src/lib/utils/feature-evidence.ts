import type { ExperimentReport, LegacyArchiveVariant } from '../types';
import { calculateMetricDelta, formatDecimal, metricNumber } from './eval';
import { normalizeLegacyArchive, primaryMetricKey } from './research';

export type DeclaredVariant = {
	name?: string;
	chunking_strategy?: string;
	query_understanding?: boolean;
	ingestion_overrides?: unknown;
	retrieval_overrides?: unknown;
};

export interface FeatureEvidenceRow {
	name: string;
	chunking: string;
	queryUnderstanding: string;
	ndcg: string;
	deltaAbsolute: string;
	deltaRelative: string;
	measurement: string;
	selected: boolean;
}

export interface FeatureEvidenceVariantDisplay {
	name: string;
	chunking: string;
	queryUnderstanding: string;
	ndcg: string;
	deltaAbsolute: string;
	deltaRelative: string;
	measurement: string;
	selected: boolean;
}

export interface FeatureEvidenceVariantData {
	name: string;
	raw: Record<string, unknown>;
	declared: DeclaredVariant | null;
	normalized: LegacyArchiveVariant | null;
	display: FeatureEvidenceVariantDisplay;
}

export interface FeatureEvidenceModel {
	rows: FeatureEvidenceRow[];
	selected: FeatureEvidenceVariantData | null;
	primaryMetricLabel: string;
	allDegraded: boolean;
}

function primaryMetricLabel(report: ExperimentReport | null | undefined): string {
	const raw = report?.primary_metric ?? '';
	const match = raw.match(/^ndcg@(.+)$/i);
	return match ? `nDCG@${match[1]}` : raw || 'Primary metric';
}

function buildVariants(report: ExperimentReport): FeatureEvidenceVariantData[] {
	const projection = normalizeLegacyArchive(report);
	const rawRows = [report.baseline, ...report.variants];
	const key = primaryMetricKey(report.primary_metric);
	const config = (report.config ?? {}) as {
		baseline?: DeclaredVariant;
		variants?: DeclaredVariant[];
	};
	const declaredForName = (name: string): DeclaredVariant | null =>
		name === report.baseline.name
			? (config.baseline ?? null)
			: (config.variants?.find((item) => item.name === name) ?? null);
	const baselineMetrics = (report.baseline.metrics ?? {}) as Record<string, unknown>;
	return rawRows.map((row) => {
		const raw = (row.metrics ?? {}) as Record<string, unknown>;
		const declared = declaredForName(row.name);
		const normalized =
			projection.variants.find((variant) => variant.name === row.name) ?? null;
		const delta = key ? calculateMetricDelta(key, baselineMetrics[key], raw[key]) : null;
		const value = key ? metricNumber(raw[key], key) : null;
		const coverage = normalized?.coverage_totals.coverage_state ?? 'not recorded';
		const status = normalized?.measurement_status ?? 'status not recorded';
		return {
			name: row.name,
			raw,
			declared,
			normalized,
			display: {
				name: row.name,
				chunking: declared?.chunking_strategy ?? 'Not declared',
				queryUnderstanding:
					declared?.query_understanding === true
						? 'On'
						: declared?.query_understanding === false
							? 'Off'
							: 'Not declared',
				ndcg: formatDecimal(value, 4),
				deltaAbsolute: delta?.absolute_label ?? 'N/A',
				deltaRelative: delta?.relative_label ?? 'N/A',
				measurement: `${status} · ${coverage}`,
				selected: false
			}
		};
	});
}

export function buildFeatureEvidenceModel(
	report: ExperimentReport | null | undefined,
	selectedName?: string
): FeatureEvidenceModel {
	if (!report) {
		return {
			rows: [],
			selected: null,
			primaryMetricLabel: primaryMetricLabel(report),
			allDegraded: false
		};
	}
	const variants = buildVariants(report);
	const effectiveName =
		selectedName === undefined
			? (variants.find((item) => item.name === 'query_understanding')?.name ??
				variants[1]?.name ??
				variants[0]?.name ??
				'')
			: selectedName;
	const selected = variants.find((item) => item.name === effectiveName) ?? null;
	const rows = variants.map((item) => ({
		...item.display,
		selected: item.name === effectiveName
	}));
	const allDegraded =
		variants.length > 0 &&
		variants.every(
			(item) =>
				item.normalized?.measurement_status === 'degraded' ||
				item.normalized?.coverage_totals.coverage_state === 'partial'
		);
	return {
		rows,
		selected,
		primaryMetricLabel: primaryMetricLabel(report),
		allDegraded
	};
}
