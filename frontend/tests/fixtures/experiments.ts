export const DEFAULT_REPORT_ID = 'medical_semantic_chunking_exp';
export const SECOND_REPORT_ID = 'second_report';
export const UNSUPPORTED_REPORT_ID = 'unsupported_report';

export function answerMetrics(
	faithfulnessMean = 0.9798534799,
	faithfulnessMeasured = 15,
	faithfulnessFailed = 42
) {
	return {
		query_count: 57,
		status: 'ok',
		factual_accuracy: { mean: 0.9965, count: 57, error_count: 0 },
		completeness: { mean: 0.7088, count: 57, error_count: 0 },
		clinical_relevance: { mean: 0.9772, count: 57, error_count: 0 },
		clarity: { mean: 0.9193, count: 57, error_count: 0 },
		answer_relevancy: { mean: 0.8594487734, count: 25, error_count: 32 },
		faithfulness: {
			mean: faithfulnessMean,
			count: faithfulnessMeasured,
			error_count: faithfulnessFailed
		}
	};
}

export interface ExperimentReportOptions {
	faithfulnessMean?: number;
	faithfulnessMeasured?: number;
	faithfulnessFailed?: number;
	schemaKind?: string;
	shaChar?: string;
}

export function experimentReportFixture(
	reportId: string,
	options: ExperimentReportOptions = {}
) {
	const {
		faithfulnessMean = 0.9798534799,
		faithfulnessMeasured = 15,
		faithfulnessFailed = 42,
		schemaKind = 'legacy_feature_addition',
		shaChar = 'a'
	} = options;
	return {
		experiment_name: reportId,
		timestamp: '2026-04-18T12:00:00Z',
		config: {},
		primary_metric: 'ndcg@10',
		baseline: {
			name: 'baseline',
			run_dir: `20260418T120000Z_${reportId}`,
			metrics: answerMetrics(faithfulnessMean, faithfulnessMeasured, faithfulnessFailed)
		},
		variants: [],
		winner: { name: 'baseline' },
		_artifact: {
			report_id: reportId,
			report_sha256: shaChar.repeat(64),
			schema_kind: schemaKind,
			availability: 'available',
			config_ref: 'medical_semantic_exp',
			config_binding: 'explicit_archive_association',
			comparable: false
		}
	};
}

export function unsupportedExperimentReport(reportId = UNSUPPORTED_REPORT_ID) {
	return experimentReportFixture(reportId, { schemaKind: 'unsupported' });
}

export function experimentReportSummary(
	reportId: string,
	overrides: Record<string, unknown> = {}
) {
	return {
		file: `experiments/outputs/${reportId}_report.json`,
		report_id: reportId,
		schema_kind: reportId === UNSUPPORTED_REPORT_ID ? 'unsupported' : 'legacy_feature_addition',
		availability: 'available',
		config_ref: 'medical_semantic_exp',
		...overrides
	};
}

export function experimentListFixture(
	reportIds: readonly string[] = [DEFAULT_REPORT_ID],
	overrides: Record<string, unknown> = {}
) {
	return {
		configs: [] as unknown[],
		reports: reportIds.map((reportId) => experimentReportSummary(reportId)),
		...overrides
	};
}

export function experimentConfigSummaryFixture(overrides: Record<string, unknown> = {}) {
	return {
		file: 'medical_semantic_exp.yaml',
		experiment_id: 'medical_semantic_exp',
		name: 'Medical semantic',
		description: '',
		variant_count: 1,
		primary_metric: 'ndcg@5',
		has_results: true,
		availability: 'available',
		...overrides
	};
}

export function experimentMetricsReportFixture() {
	return {
		experiment_name: DEFAULT_REPORT_ID,
		timestamp: '2026-01-01T00:00:00Z',
		primary_metric: 'ndcg@5',
		target_improvement: 0.03,
		any_target_met: true,
		winner: { name: 'variant1' },
		_artifact: {
			report_id: DEFAULT_REPORT_ID,
			report_sha256: 'a'.repeat(64),
			schema_kind: 'legacy_feature_addition',
			availability: 'available',
			config_ref: 'medical_semantic_exp',
			config_binding: null,
			case_records_availability: 'not_exposed_by_report_api',
			comparable: false
		},
		config: {},
		baseline: {
			name: 'baseline',
			run_dir: 'baseline-run',
			metrics: { ndcg_at_k: 0.5, latency_p50_ms: 100, faithfulness: 0.9 }
		},
		variants: [
			{
				name: 'variant1',
				run_dir: 'variant-run',
				metrics: { ndcg_at_k: 0.6, latency_p50_ms: 200 }
			}
		]
	};
}

export function experimentConfigDetailFixture(overrides: Record<string, unknown> = {}) {
	return {
		schema_version: 1,
		metadata: { name: 'Medical semantic', description: '', tags: [] },
		ingestion: {},
		retrieval: {},
		embedding_index: {},
		dataset: {},
		evaluation: {},
		variants: [],
		experiment_file: 'medical_semantic_exp.yaml',
		...overrides
	};
}

export function featureVariantFixture(name: string, ndcg: number) {
	return {
		name,
		run_dir: `20260417T183423Z_${name}`,
		metrics: {
			query_count: 57,
			status: 'degraded',
			ndcg_at_k: ndcg,
			mrr: 0.6459064327485381,
			hit_rate_at_k: 0.7894736842105263,
			latency_p50_ms: 226
		}
	};
}

export function featureExperimentReportFixture() {
	return {
		experiment_name: DEFAULT_REPORT_ID,
		timestamp: '2026-04-18T12:00:00Z',
		config: {
			name: DEFAULT_REPORT_ID,
			baseline: {
				name: 'baseline',
				chunking_strategy: 'chonkie_semantic',
				query_understanding: false
			},
			variants: [
				{
					name: 'medical_chunking',
					chunking_strategy: 'medical_semantic',
					query_understanding: false
				},
				{
					name: 'query_understanding',
					chunking_strategy: 'chonkie_semantic',
					query_understanding: true
				},
				{
					name: 'both_features',
					chunking_strategy: 'medical_semantic',
					query_understanding: true
				}
			]
		},
		baseline: featureVariantFixture('baseline', 0.6596215032368163),
		variants: [
			featureVariantFixture('medical_chunking', 0.6596215032368163),
			featureVariantFixture('query_understanding', 0.7008913796906576),
			featureVariantFixture('both_features', 0.7008913796906576)
		],
		winner: { name: 'query_understanding' },
		primary_metric: 'ndcg@5',
		target_improvement: 0.03,
		any_target_met: true,
		_artifact: {
			report_id: DEFAULT_REPORT_ID,
			report_sha256: 'a'.repeat(64),
			schema_kind: 'legacy_feature_addition',
			availability: 'available',
			config_ref: 'medical_semantic_exp',
			config_binding: 'explicit_archive_association',
			comparable: false
		}
	};
}

export function workspaceExperimentReportFixture() {
	return {
		experiment_name: DEFAULT_REPORT_ID,
		timestamp: '2026-04-18T12:00:00Z',
		config: {},
		primary_metric: 'ndcg@10',
		baseline: {
			name: 'baseline',
			run_dir: '20260418T120000Z_baseline',
			metrics: {
				query_count: 57,
				status: 'ok',
				factual_accuracy: { mean: 0.9965, count: 57, error_count: 0 },
				completeness: { mean: 0.7088, count: 57, error_count: 0 },
				clinical_relevance: { mean: 0.9772, count: 57, error_count: 0 },
				clarity: { mean: 0.9193, count: 57, error_count: 0 },
				answer_relevancy: { mean: 0.8594487734, count: 25, error_count: 32 },
				faithfulness: { mean: 0.9798534799, count: 15, error_count: 42 }
			}
		},
		variants: [],
		winner: { name: 'baseline' },
		_artifact: {
			report_id: DEFAULT_REPORT_ID,
			report_sha256: 'a'.repeat(64),
			schema_kind: 'legacy_feature_addition',
			availability: 'available',
			config_ref: 'medical_semantic_exp',
			config_binding: 'explicit_archive_association',
			comparable: false
		}
	};
}
