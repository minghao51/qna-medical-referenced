export { extractRetrievalConfig } from './chat-view-model';

export function getPipelineStepDetails(step: {
	name: string;
	skipped: boolean;
	details: Record<string, unknown>;
}): string {
	if (step.skipped) {
		const reasons: Record<string, string> = {
			query_expansion: 'Always runs',
			semantic_search: 'Always runs',
			keyword_search: 'Disabled (semantic-only mode)',
			score_fusion: 'Disabled (not hybrid mode)',
			reranking: 'Disabled (diversification off)'
		};
		return reasons[step.name] || 'Skipped';
	}
	const details: string[] = [];
	const expandedQueries = step.details.expanded_queries as { length: number } | null | undefined;
	if (expandedQueries && expandedQueries.length > 1) {
		details.push(`${expandedQueries.length} queries`);
	}
	if (step.details.hyde_enabled) {
		details.push('HyDE enabled');
	}
	return details.join(' | ') || 'Completed';
}

export function getPipelineDetailList(
	step: { details: Record<string, unknown> },
	key: string
): string[] {
	const value = step.details[key];
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export type PipelineDetailValue =
	| string
	| number
	| boolean
	| null
	| undefined
	| PipelineDetailValue[]
	| { [key: string]: PipelineDetailValue };

export function getPipelineDetailValue(
	step: { details: Record<string, unknown> },
	key: string
): PipelineDetailValue {
	return step.details[key] as PipelineDetailValue;
}
