export function globalSourceTypeCounts(): Record<string, number> {
	return { pdf: 1306, html: 597, reference_csv: 460, markdown: 110 };
}

export function pdfDocumentItem(overrides: Record<string, unknown> = {}) {
	return {
		id: 'pdf-1',
		source: 'guidelines/lipid.pdf',
		page: 4,
		source_type: 'pdf',
		source_class: 'guideline_pdf',
		content_type: 'paragraph',
		content_preview: 'LDL-C contributes to plaque buildup in arteries.',
		content_length: 1200,
		canonical_label: 'Lipid guideline',
		display_label: null,
		logical_name: 'lipid_guideline',
		source_url: 'https://example.org/guideline',
		domain: 'example.org',
		...overrides
	};
}

export function htmlDocumentItem(overrides: Record<string, unknown> = {}) {
	return {
		id: 'html-1',
		source: 'pages/healthhub.html',
		page: 1,
		source_type: 'html',
		source_class: 'healthhub_html',
		content_type: 'paragraph',
		content_preview: 'A healthy diet supports cholesterol management.',
		content_length: 900,
		canonical_label: 'HealthHub cholesterol',
		display_label: null,
		logical_name: 'healthhub_cholesterol',
		source_url: 'https://www.healthhub.sg/cholesterol',
		domain: 'www.healthhub.sg',
		...overrides
	};
}

export function minimalDocumentItem(overrides: Record<string, unknown> = {}) {
	return {
		id: 'chunk-1',
		source: 'source.pdf',
		page: 1,
		source_type: 'pdf',
		source_class: 'guideline_pdf',
		content_type: 'paragraph',
		content_preview: 'A short indexed excerpt.',
		content_length: 24,
		...overrides
	};
}

export function documentListResponse(overrides: Record<string, unknown> = {}) {
	return {
		total: 2473,
		offset: 0,
		limit: 50,
		items: [pdfDocumentItem(), htmlDocumentItem()],
		source_type_counts: globalSourceTypeCounts(),
		global_source_type_counts: globalSourceTypeCounts(),
		index_metadata: {},
		index_identity: 'd'.repeat(64),
		...overrides
	};
}

export function pdfDocumentDetail(overrides: Record<string, unknown> = {}) {
	return {
		id: 'pdf-1',
		content: 'LDL-C contributes to plaque buildup in arteries.',
		metadata: {},
		content_length: 1200,
		canonical_label: 'Lipid guideline',
		display_label: null,
		logical_name: 'lipid_guideline',
		source_url: 'https://example.org/guideline',
		domain: 'example.org',
		source_type: 'pdf',
		source_class: 'guideline_pdf',
		page: 4,
		...overrides
	};
}

export function htmlDocumentDetail(overrides: Record<string, unknown> = {}) {
	return {
		id: 'html-1',
		content: 'HTML content',
		metadata: {},
		content_length: 12,
		canonical_label: 'HealthHub cholesterol',
		display_label: null,
		logical_name: 'healthhub_cholesterol',
		source_url: 'javascript:alert(1)',
		domain: 'www.healthhub.sg',
		source_type: 'html',
		source_class: 'healthhub_html',
		page: 1,
		...overrides
	};
}
