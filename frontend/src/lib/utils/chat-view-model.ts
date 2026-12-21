import type { ChatSource, Message, MessageStatus, PipelineTrace, SourceDomainType } from '$lib/types';
import { getDomainType } from '$lib/confidenceCalculator';
import { getSafeExternalUrl } from '$lib/utils/url';

export type RenderableSource = {
	canonicalLabel: string;
	displayLabel: string;
	source: string;
	url: string | null;
	page?: number;
	sourceType: string;
	sourceClass: string;
	domain: string | null;
	domainType: SourceDomainType;
	contentType?: string;
	key: string;
};

export type TurnSummary = {
	index: number;
	number: number;
	question: string;
	status: MessageStatus | undefined;
};

function inferSourceType(source: string): string {
	const lowered = source.toLowerCase();
	if (lowered.endsWith('.pdf')) return 'pdf';
	if (lowered.endsWith('.csv')) return 'reference_csv';
	if (lowered.endsWith('.md') || lowered.endsWith('.html')) return 'html';
	return 'other';
}

export function normalizeChatSource(source: ChatSource | string): RenderableSource {
	if (typeof source === 'string') {
		const safeUrl = getSafeExternalUrl(source);
		const domain = safeUrl ? new URL(safeUrl).hostname.toLowerCase() : null;
		const sourceType = inferSourceType(source);
		return {
			canonicalLabel: source,
			displayLabel: source,
			source,
			url: safeUrl,
			sourceType,
			sourceClass: sourceType === 'reference_csv' ? 'reference_csv' : 'unknown',
			domain,
			domainType: domain ? getDomainType(domain) : 'unknown',
			key: `${safeUrl ?? source}::`
		};
	}

	const safeUrl = getSafeExternalUrl(source.source_url || source.url);
	const canonicalLabel =
		source.canonical_label || source.display_label || source.label || source.source || 'Unknown source';
	const displayLabel = source.display_label || source.label || canonicalLabel;
	const canonicalSource = source.source || source.source_url || source.url || canonicalLabel;
	const domain = source.domain || (safeUrl ? new URL(safeUrl).hostname.toLowerCase() : null);
	const sourceType = source.source_type || inferSourceType(canonicalSource);
	const sourceClass =
		source.source_class || (sourceType === 'reference_csv' ? 'reference_csv' : 'unknown');
	return {
		canonicalLabel,
		displayLabel,
		source: canonicalSource,
		url: safeUrl,
		page: source.page,
		sourceType,
		sourceClass,
		domain,
		domainType: source.domain_type || (domain ? getDomainType(domain) : 'unknown'),
		contentType: source.content_type,
		key: `${canonicalSource}::${source.page ?? ''}`
	};
}

export function getRenderableSources(
	sources: readonly (ChatSource | string)[]
): RenderableSource[] {
	if (!sources?.length) return [];

	const deduped = new Map<string, RenderableSource>();
	for (const source of sources) {
		const normalized = normalizeChatSource(source);
		if (!deduped.has(normalized.key)) {
			deduped.set(normalized.key, normalized);
		}
	}

	return Array.from(deduped.values());
}

export function buildSourceDistribution(
	sources: readonly RenderableSource[],
	field: 'sourceType' | 'sourceClass',
	label: (value: string) => string
): Record<string, number> {
	return sources.reduce<Record<string, number>>((acc, source) => {
		const value = source[field];
		if (!value || value === 'unknown') return acc;
		const resolved = label(value);
		acc[resolved] = (acc[resolved] ?? 0) + 1;
		return acc;
	}, {});
}

export function summarizeTurns(messages: readonly Message[]): TurnSummary[] {
	return messages.flatMap((message, index) => {
		if (message.role !== 'assistant') return [];
		const question =
			messages
				.slice(0, index)
				.reverse()
				.find((candidate) => candidate.role === 'user')?.content ?? 'Recorded turn';
		const number = messages
			.slice(0, index + 1)
			.filter((candidate) => candidate.role === 'assistant').length;
		return [{ index, number, question, status: message.status }];
	});
}

export function extractRetrievalConfig(pipeline: PipelineTrace): Record<string, unknown> | null {
	const steps = pipeline.retrieval?.steps ?? [];
	for (const step of steps) {
		if (step.details?.search_mode !== undefined) {
			return step.details as Record<string, unknown>;
		}
	}
	return null;
}

export function formatMessageStatus(status: MessageStatus | undefined): string {
	if (!status) return 'Recorded';
	return status.charAt(0).toUpperCase() + status.slice(1);
}

export function formatMessageTime(timestamp: number): string {
	return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function hasPipeline(message: Message): boolean {
	return message.role === 'assistant' && message.pipeline !== undefined;
}
