import type { ExperimentConfigSummary, ExperimentVariantResult } from '$lib/types';
import { metricNumber } from './metrics';

export function countExperimentConfigNames(
	configs: ExperimentConfigSummary[]
): Record<string, number> {
	return configs.reduce<Record<string, number>>((counts, config) => {
		counts[config.name] = (counts[config.name] ?? 0) + 1;
		return counts;
	}, {});
}

export function buildExperimentChartData(
	baseline: ExperimentVariantResult,
	variants: ExperimentVariantResult[],
	metricKey: string
) {
	const all = [baseline, ...variants];
	return {
		labels: all.map((v) => v.name),
		datasets: [
			{
				label: metricKey,
				data: all.map((v) => metricNumber(
					(v.metrics as Record<string, unknown>)[metricKey], metricKey
				)),
				backgroundColor: '#006b61',
				borderRadius: 6
			}
		]
	};
}

export function collectExperimentMetricKeys(
	baseline: ExperimentVariantResult,
	variants: ExperimentVariantResult[]
): string[] {
	const keys = new Set<string>();
	for (const v of [baseline, ...variants]) {
		const m = v.metrics as Record<string, unknown>;
		for (const k of Object.keys(m)) {
			if (typeof m[k] === 'number' && Number.isFinite(m[k])
				&& !k.startsWith('by_') && !k.startsWith('retrieval_')) {
				keys.add(k);
			}
		}
	}
	return Array.from(keys).sort();
}
