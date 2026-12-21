export function evaluationLatestFixture(overrides: Record<string, unknown> = {}) {
	return {
		run_dir: '20261016T120000Z_latest',
		summary: {
			status: 'ok',
			duration_s: 2,
			failed_thresholds_count: 0,
			retrieval_metrics: {
				query_count: 2,
				hit_rate_at_k: 1,
				mrr: 0.75,
				ndcg_at_k: 0.8,
				latency_p50_ms: 10,
				latency_p95_ms: 20
			},
			l6_answer_quality_metrics: { status: 'not_applicable' }
		},
		retrieval_metrics: {
			query_count: 2,
			hit_rate_at_k: 1,
			precision_at_k: 0.5,
			recall_at_k: 1,
			mrr: 0.75,
			ndcg_at_k: 0.8,
			source_hit_rate: 1,
			exact_chunk_hit_rate: 1,
			evidence_hit_rate: 1,
			latency_p50_ms: 10,
			latency_p95_ms: 20,
			hit_rate_at_k_high_conf: 1,
			mrr_high_conf: 0.75
		},
		...overrides
	};
}

export function evaluationHistoryFixture(overrides: Record<string, unknown> = {}) {
	return {
		runs: [
			{
				run_dir: '20261016T110000Z_legacy-invalid',
				timestamp: '20261016T110000Z',
				status: 'failed',
				comparable: false,
				artifact_compatibility: 'legacy',
				duration_s: null,
				failed_thresholds_count: 1,
				retrieval_metrics: {
					query_count: 2,
					hit_rate_at_k: null,
					mrr: null,
					latency_p50_ms: null,
					latency_p95_ms: null
				},
				source: 'local',
				experiment_name: 'legacy-invalid'
			},
			{
				run_dir: '20261016T100000Z_unsupported',
				timestamp: '20261016T100000Z',
				status: 'ok',
				comparable: false,
				artifact_compatibility: 'unsupported',
				duration_s: 3,
				failed_thresholds_count: 0,
				retrieval_metrics: {
					query_count: 3,
					hit_rate_at_k: 0.8,
					mrr: 0.6,
					latency_p50_ms: 12,
					latency_p95_ms: 24
				},
				source: 'local',
				experiment_name: 'unsupported'
			}
		],
		summary: {
			total_runs: 2,
			avg_hit_rate: null,
			avg_mrr: null,
			avg_latency_p50: null,
			avg_duration: null,
			sources: { local: 2 } as Record<string, number>
		},
		...overrides
	};
}

export function emptyEvaluationHistoryFixture() {
	return {
		runs: [] as unknown[],
		summary: {} as Record<string, unknown>,
		sources: { mode: 'local' }
	};
}

export function qualityEvaluationFixture() {
	return {
		run_dir: '20260320T101010.123456Z_baseline',
		step_metrics: {
			l1: {
				aggregate: {
					pairs_evaluated: 12,
					markdown_empty_rate: 0.02,
					retention_ratio_mean: 0.88,
					content_density_mean: 0.74,
					boilerplate_ratio_mean: 0.12,
					heading_preservation_rate_mean: 0.91,
					table_preservation_rate_mean: 0.66,
					page_classification_distribution: {
						article: 8,
						'navigation-heavy': 2,
						'index/listing': 2
					}
				},
				records: [],
				findings: []
			},
			l2: {
				aggregate: {
					pdf_file_count: 6,
					page_extraction_coverage: 0.97,
					empty_page_rate: 0.01,
					extractor_fallback_rate: 0.11,
					low_confidence_page_rate: 0.06,
					ocr_required_rate: 0.03
				},
				records: [],
				findings: []
			},
			l3: {
				aggregate: {
					document_count: 24,
					chunk_count: 180,
					duplicate_chunk_rate: 0.03,
					boundary_cut_rate: 0.04,
					observed_overlap_mean: 0.18,
					table_row_split_violations: 0,
					chunk_quality_histogram: {
						high: 120,
						medium: 50,
						low: 10
					},
					section_integrity_rate: 0.93,
					low_quality_chunk_exclusion_rate: 0.07
				},
				records: [],
				findings: []
			}
		},
		retrieval_metrics: {
			query_count: 25,
			hit_rate_at_k: 0.84,
			precision_at_k: 0.63,
			recall_at_k: 0.79,
			mrr: 0.71,
			ndcg_at_k: 0.76,
			source_hit_rate: 0.8,
			exact_chunk_hit_rate: 0.56,
			evidence_hit_rate: 0.68,
			latency_p50_ms: 120,
			latency_p95_ms: 240,
			hit_rate_at_k_high_conf: 0.89,
			mrr_high_conf: 0.78,
			dedup_hit_rate_at_k: 0.81,
			dedup_precision_at_k: 0.66,
			dedup_mrr: 0.69,
			unique_source_hit_rate_at_k: 0.74,
			unique_source_precision_at_k: 0.6,
			duplicate_source_ratio_mean: 0.12,
			duplicate_doc_ratio_mean: 0.08,
			exact_chunk_hit_rate_high_conf: 0.61,
			evidence_hit_rate_high_conf: 0.73,
			topic_false_positive_rate: 0.09
		}
	};
}
