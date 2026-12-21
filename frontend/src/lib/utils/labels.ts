export type LabelTable = Readonly<Record<string, string>>;

export const CHAT_SOURCE_TYPE_LABELS: LabelTable = {
	pdf: 'PDF',
	html: 'HTML',
	reference_csv: 'Reference CSV',
	other: 'Other'
};

export const WORKSPACE_SOURCE_TYPE_LABELS: LabelTable = {
	pdf: 'PDF',
	html: 'HTML',
	markdown: 'Markdown',
	reference_csv: 'Lab reference',
	csv: 'Lab reference',
	reference: 'Lab reference'
};

export function titleCase(value: string): string {
	return value
		.split(/[_\s-]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(' ');
}

export function labelOrDefault(
	value: string,
	table: LabelTable,
	fallback: (value: string) => string
): string {
	return table[value] ?? fallback(value);
}

export const SOURCE_CLASS_LABELS: LabelTable = {
	guideline_pdf: 'Guideline PDF',
	guideline_html: 'Guideline HTML',
	reference_csv: 'Reference CSV',
	index_page: 'Index Page',
	unknown: 'Unknown'
};
