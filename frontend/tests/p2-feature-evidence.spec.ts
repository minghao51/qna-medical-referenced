import { test, expect } from '@playwright/test';
import { buildFeatureEvidenceModel } from '../src/lib/utils/feature-evidence';
import type { ExperimentReport } from '../src/lib/types';
import {
	capabilities,
	rerankingStudy
} from '../src/lib/content/feature-evidence-content';
import {
	DEFAULT_REPORT_ID,
	featureExperimentReportFixture
} from './fixtures';

function reportFixture(): ExperimentReport {
	return featureExperimentReportFixture() as unknown as ExperimentReport;
}

test.describe('feature evidence content', () => {
	test('keeps the static capability and reranking study content', () => {
		expect(capabilities).toEqual([
			{
				title: 'Query understanding',
				implementation: 'Rule-based classification and retrieval-parameter routing',
				evidence: '57-query archive: nDCG@5 +0.0413 (+6.3%) for the declared variants',
				scope: 'Declared on in the archived variants. Effective runtime configuration is unverified.',
				refs: 'src/rag/query_understanding/classifier.py · src/rag/query_understanding/router.py'
			},
			{
				title: 'Medical semantic chunking',
				implementation: 'Optional medical-aware chunking strategy',
				evidence: '57-query archive: identical ranking metrics to the chonkie baseline',
				scope: 'Declared strategy only; no measurable ranking difference on this report.',
				refs: 'src/ingestion/steps/chunking/medical_semantic.py · strategies.py'
			},
			{
				title: 'Cross-encoder reranking',
				implementation: 'Opt-in reranking stage with local model assets',
				evidence: 'Separate 54-query retrieval study: +0.0392 nDCG, +248.5 ms p50',
				scope: 'Different dataset and retrieval-only recovery; never pooled with the 57-query report.',
				refs: 'src/rag/reranker.py · optional pyproject reranking group'
			},
			{
				title: 'HyDE / HyPE / enrichment',
				implementation: 'Optional query-time and index-time features',
				evidence: '54-query note: no retrieval-quality lift; only small latency differences',
				scope: 'Not justified by the reported retrieval evidence; effective settings unverified.',
				refs: 'src/rag/hyde.py · src/ingestion/steps/enrich_chunks.py'
			}
		]);
		expect(rerankingStudy).toEqual([
			{ variant: 'No reranking', ndcg: '0.6813', p50: '236.5 ms' },
			{ variant: 'Cross-encoder only', ndcg: '0.7205', p50: '485.0 ms' },
			{ variant: 'MMR only', ndcg: '0.6647', p50: '538.0 ms' },
			{ variant: 'Both reranking', ndcg: '0.6647', p50: '774.0 ms' }
		]);
	});
});

test.describe('feature evidence model', () => {
	test('projects rows in report order and selects query_understanding by default', () => {
		const model = buildFeatureEvidenceModel(reportFixture());

		expect(model.primaryMetricLabel).toBe('nDCG@5');
		expect(model.rows.map((row) => row.name)).toEqual([
			'baseline',
			'medical_chunking',
			'query_understanding',
			'both_features'
		]);
		expect(model.rows.map((row) => row.selected)).toEqual([false, false, true, false]);
		expect(model.rows[0]).toEqual({
			name: 'baseline',
			chunking: 'chonkie_semantic',
			queryUnderstanding: 'Off',
			ndcg: '0.6596',
			deltaAbsolute: '0.0000',
			deltaRelative: '0.0%',
			measurement: 'degraded · not_recorded',
			selected: false
		});
		expect(model.rows[2]).toEqual({
			name: 'query_understanding',
			chunking: 'chonkie_semantic',
			queryUnderstanding: 'On',
			ndcg: '0.7009',
			deltaAbsolute: '+0.0413',
			deltaRelative: '+6.3%',
			measurement: 'degraded · not_recorded',
			selected: true
		});
		expect(model.selected?.name).toBe('query_understanding');
		expect(model.selected?.declared).toEqual({
			name: 'query_understanding',
			chunking_strategy: 'chonkie_semantic',
			query_understanding: true
		});
		expect(model.selected?.display.ndcg).toBe('0.7009');
		expect(model.selected?.normalized?.measurement_status).toBe('degraded');
		expect(model.selected?.normalized?.coverage_totals.coverage_state).toBe('not_recorded');
		expect(model.allDegraded).toBe(true);
	});

	test('uses an explicit selected name without changing row order', () => {
		const model = buildFeatureEvidenceModel(
			reportFixture(),
			'medical_chunking'
		);

		expect(model.rows.map((row) => row.selected)).toEqual([false, true, false, false]);
		expect(model.selected?.name).toBe('medical_chunking');
		expect(model.selected?.display.measurement).toBe('degraded · not_recorded');
		expect(model.selected?.display.deltaAbsolute).toBe('0.0000');
	});

	test('falls back to the second variant, then the first, when query_understanding is absent', () => {
		const base = reportFixture();
		const withoutQueryUnderstanding = {
			...base,
			variants: base.variants.filter((variant) => variant.name !== 'query_understanding')
		};
		const secondFallback = buildFeatureEvidenceModel(withoutQueryUnderstanding);
		expect(secondFallback.selected?.name).toBe('medical_chunking');
		expect(secondFallback.rows.map((row) => row.selected)).toEqual([false, true, false]);

		const onlyFirst = buildFeatureEvidenceModel({ ...base, variants: [] });
		expect(onlyFirst.selected?.name).toBe('baseline');
		expect(onlyFirst.rows.map((row) => row.selected)).toEqual([true]);
	});

	test('treats an unknown explicit name as no selection and a null report as empty', () => {
		const missing = buildFeatureEvidenceModel(reportFixture(), 'nope');
		expect(missing.selected).toBeNull();
		expect(missing.rows.every((row) => !row.selected)).toBe(true);

		const empty = buildFeatureEvidenceModel(null);
		expect(empty).toEqual({
			rows: [],
			selected: null,
			primaryMetricLabel: 'Primary metric',
			allDegraded: false
		});
	});

	test('keeps nDCG label normalization, metric fallback and mixed degradation wording state', () => {
		const base = reportFixture();
		const upper = buildFeatureEvidenceModel({ ...base, primary_metric: 'NDCG@10' });
		expect(upper.primaryMetricLabel).toBe('nDCG@10');

		const raw = buildFeatureEvidenceModel({ ...base, primary_metric: 'mrr' });
		expect(raw.primaryMetricLabel).toBe('mrr');
		expect(raw.selected?.display.ndcg).toBe('0.6459');
		expect(raw.selected?.display.deltaAbsolute).toBe('0.0000');
		expect(raw.selected?.display.deltaRelative).toBe('0.0%');

		const unknown = buildFeatureEvidenceModel({ ...base, primary_metric: 'mystery@5' });
		expect(unknown.primaryMetricLabel).toBe('mystery@5');
		expect(unknown.selected?.display.ndcg).toBe('N/A');
		expect(unknown.selected?.display.deltaAbsolute).toBe('N/A');
		expect(unknown.selected?.display.deltaRelative).toBe('N/A');

		const emptyMetric = buildFeatureEvidenceModel({ ...base, primary_metric: '' });
		expect(emptyMetric.primaryMetricLabel).toBe('Primary metric');

		const degraded = buildFeatureEvidenceModel(base, 'medical_chunking');
		expect(degraded.allDegraded).toBe(true);

		const baselineOnly = buildFeatureEvidenceModel({
			...base,
			experiment_name: DEFAULT_REPORT_ID,
			variants: []
		});
		expect(baselineOnly.allDegraded).toBe(true);
	});
});
