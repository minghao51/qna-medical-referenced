import type { ChatSource, PipelineTrace } from '$lib/types';

export interface ChatStreamState {
	content: string;
	sources: ChatSource[] | null;
	pipeline: PipelineTrace | null;
	terminal: 'complete' | 'error' | null;
	malformed: boolean;
	error: string | null;
}

export function initialChatStreamState(): ChatStreamState {
	return {
		content: '',
		sources: null,
		pipeline: null,
		terminal: null,
		malformed: false,
		error: null
	};
}

/**
 * Apply one SSE data frame to the stream state.
 *
 * Malformed frames only set `malformed`: when it was already true the identical
 * state object is returned, and otherwise the returned object differs from the
 * input only in `malformed`. The page relies on that to keep the original
 * per-frame update skip for malformed frames.
 */
export function reduceChatFrame(state: ChatStreamState, frame: string): ChatStreamState {
	let data: Record<string, unknown>;
	try {
		const parsed = JSON.parse(frame);
		if (!parsed || typeof parsed !== 'object') {
			return state.malformed ? state : { ...state, malformed: true };
		}
		data = parsed as Record<string, unknown>;
	} catch {
		console.error('Failed to parse SSE data frame');
		return state.malformed ? state : { ...state, malformed: true };
	}

	const next: ChatStreamState = { ...state };
	if (typeof data.content === 'string') {
		next.content += data.content;
	}
	if (data.done === true) {
		if (data.sources) next.sources = data.sources as ChatSource[];
		if (data.pipeline) {
			next.pipeline = data.pipeline as PipelineTrace;
		}
		if (data.error) {
			next.terminal = 'error';
			const code = data.error_code ? `[${data.error_code}] ` : '';
			const req = data.request_id ? ` (request ${data.request_id})` : '';
			next.error = `${code}${String(data.error)}${req}`;
		} else {
			next.terminal = 'complete';
		}
	}
	return next;
}

export function finishChatStream(state: ChatStreamState): ChatStreamState {
	if (state.terminal !== null) return state;
	if (state.malformed) {
		return {
			...state,
			error: 'The response stream contained malformed events; partial output is retained.'
		};
	}
	return state;
}
