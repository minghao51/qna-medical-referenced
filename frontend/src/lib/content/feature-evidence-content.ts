export interface FeatureCapability {
	title: string;
	implementation: string;
	evidence: string;
	scope: string;
	refs: string;
}

export interface RerankingStudyRow {
	variant: string;
	ndcg: string;
	p50: string;
}

export const capabilities: FeatureCapability[] = [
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
];

export const rerankingStudy: RerankingStudyRow[] = [
	{ variant: 'No reranking', ndcg: '0.6813', p50: '236.5 ms' },
	{ variant: 'Cross-encoder only', ndcg: '0.7205', p50: '485.0 ms' },
	{ variant: 'MMR only', ndcg: '0.6647', p50: '538.0 ms' },
	{ variant: 'Both reranking', ndcg: '0.6647', p50: '774.0 ms' }
];
