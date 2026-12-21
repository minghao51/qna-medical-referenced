import type { FullAblationResponse, FullAblationRun } from '$lib/types';
import { formatMetricValue } from './format';

export type AblationDimensionKey =
	| 'all'
	| 'pdf_extraction'
	| 'html_extraction'
	| 'chunking_strategy'
	| 'chunk_size'
	| 'retrieval'
	| 'combined';

export function getVisibleAblationRuns(
	d: FullAblationResponse | null,
	dim: AblationDimensionKey
): FullAblationRun[] {
	if (!d) return [];
	if (dim === 'all') return d.runs;
	return d.dimensions[dim] ?? [];
}

export function buildAblationChartData(
	runs: FullAblationRun[],
	optimal: string,
	baseline: string
) {
	return {
		labels: runs.map((r) => r.variant),
		datasets: [
			{
				label: 'NDCG@K',
				data: runs.map((r) => r.ndcg_at_k ?? 0),
				backgroundColor: runs.map((r) => {
					if (r.variant === optimal) return '#10b981';
					if (r.variant === baseline) return '#6366f1';
					return '#94a3b8';
				}),
				borderRadius: 6
			}
		]
	};
}

export function getAblationImpactColor(impact: string): string {
	if (impact === 'high') return '#ef4444';
	if (impact === 'medium') return '#f59e0b';
	return '#6b7280';
}

export function formatAblationDeltaLabel(delta?: number): string {
	if (delta == null) return '';
	const sign = delta >= 0 ? '+' : '';
	return `${sign}${formatMetricValue(delta * 100, { digits: 1, suffix: '%', missing: '' })}`;
}

export function formatAblationLatency(value?: number): string {
	if (!value) return '—';
	return Number.isInteger(value)
		? formatMetricValue(value, { digits: 0, suffix: 'ms', missing: '—' })
		: `${value}ms`;
}
