export const ASSISTANT_MESSAGE =
	'LDL cholesterol is often called "bad" cholesterol because elevated levels increase cardiovascular risk.';

export function chatSources() {
	return [
		{
			label: 'MOH Lipids Guidance page 2',
			source: 'moh.gov.sg',
			url: 'https://www.moh.gov.sg/resources-statistics/reports/lipids-guidance',
			page: 2
		},
		{
			label: 'HealthHub Cholesterol Guide',
			source: 'healthhub.sg',
			url: 'https://www.healthhub.sg/a-z/diseases-and-conditions/high-blood-cholesterol'
		}
	];
}

export function pipelineChatSources() {
	const sources = chatSources();
	return [...sources, { ...sources[0] }];
}

export function pipelineTrace() {
	return {
		retrieval: {
			query: 'What is LDL cholesterol?',
			top_k: 5,
			timing_ms: 120,
			score_weights: {
				semantic: 0.6,
				keyword: 0.2,
				source: 0.2
			},
			documents: [
				{
					id: 'doc-1',
					content:
						'LDL cholesterol contributes to plaque buildup in arteries and is a major cardiovascular risk factor.',
					source: 'healthhub.sg',
					page: 2,
					semantic_score: 0.91,
					keyword_score: 0.72,
					source_boost: 0.9,
					combined_score: 0.87,
					rank: 1
				}
			]
		},
		context: {
			total_chunks: 3,
			total_chars: 1480,
			sources: ['healthhub.sg', 'moh.gov.sg'],
			preview: 'LDL cholesterol contributes to plaque buildup and higher cardiovascular risk.'
		},
		generation: {
			model: 'qwen3.5-flash',
			timing_ms: 420,
			tokens_estimate: 180
		},
		total_time_ms: 540
	};
}
