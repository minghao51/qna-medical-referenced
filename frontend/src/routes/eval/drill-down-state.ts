import type { DrillDownPoint } from '$lib/types';

export function emptyDrillDownState(): {
	open: boolean;
	metric: string;
	stage: string;
	currentValue: number;
	records: Array<Record<string, unknown>>;
	historicalData: DrillDownPoint[];
} {
	return {
		open: false,
		metric: '',
		stage: '',
		currentValue: 0,
		records: [],
		historicalData: []
	};
}
