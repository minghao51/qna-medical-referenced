export function formatScore(score: number): string {
	return (score * 100).toFixed(1);
}

export function formatCount(value: number | null | undefined, missing: string): string {
	return typeof value === 'number' && Number.isFinite(value)
		? value.toLocaleString('en-US')
		: missing;
}

export function boundedPercent(
	part: number | null | undefined,
	whole: number | null | undefined
): number {
	if (typeof part !== 'number' || typeof whole !== 'number' || whole <= 0) return 0;
	return Math.min(100, Math.max(0, (part / whole) * 100));
}

export function formatReportDate(value: string | null | undefined): string {
	if (!value) return 'Date not provided';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString('en-GB', {
		year: 'numeric',
		month: 'short',
		day: 'numeric'
	});
}

export function formatMetricValue(
	value: unknown,
	options: { digits: number; suffix?: string; missing: string }
): string {
	return typeof value === 'number' && Number.isFinite(value)
		? `${value.toFixed(options.digits)}${options.suffix ?? ''}`
		: options.missing;
}
