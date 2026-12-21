export function createRequestSequence(): {
	next(): number;
	isCurrent(token: number): boolean;
	invalidate(): void;
} {
	let current = 0;
	return {
		next(): number {
			current += 1;
			return current;
		},
		isCurrent(token: number): boolean {
			return token === current;
		},
		invalidate(): void {
			current += 1;
		}
	};
}
