import { test, expect } from '@playwright/test';
import {
	formatEvidenceKind,
	getEvidenceDisplayName,
	getEvidenceFacetCounts,
	getEvidenceLocation,
	getEvidencePageRange,
	getEvidenceSourceFile,
	parseEvidenceQuery,
	serializeEvidenceQuery
} from '../src/lib/utils/evidence';

test.describe('evidence query URL state', () => {
	test('parses filter type and safe raw offset from the search string', () => {
		expect(parseEvidenceQuery('')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?source_type=pdf')).toEqual({ filterType: 'pdf', offset: 0 });
		expect(parseEvidenceQuery('?source_type=pdf&offset=50')).toEqual({
			filterType: 'pdf',
			offset: 50
		});
		expect(parseEvidenceQuery('?source_type=%20pdf%20')).toEqual({
			filterType: 'pdf',
			offset: 0
		});
		expect(parseEvidenceQuery('?offset=25')).toEqual({ filterType: '', offset: 25 });
		expect(parseEvidenceQuery('?offset=0')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?offset=')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?offset=-1')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?offset=1.5')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?offset=abc')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?source_type=')).toEqual({ filterType: '', offset: 0 });
		expect(parseEvidenceQuery('?source_type=pdf&source_type=html&offset=5&offset=10')).toEqual({
			filterType: 'pdf',
			offset: 5
		});
	});

	test('serializes only non-empty filter type and positive offset', () => {
		expect(serializeEvidenceQuery({ filterType: '', offset: 0 })).toBe('');
		expect(serializeEvidenceQuery({ filterType: 'pdf', offset: 0 })).toBe('?source_type=pdf');
		expect(serializeEvidenceQuery({ filterType: '', offset: 50 })).toBe('?offset=50');
		expect(serializeEvidenceQuery({ filterType: 'pdf', offset: 50 })).toBe(
			'?source_type=pdf&offset=50'
		);
		expect(serializeEvidenceQuery({ filterType: 'reference_csv', offset: 0 })).toBe(
			'?source_type=reference_csv'
		);
		expect(serializeEvidenceQuery({ filterType: 'pdf', offset: -5 })).toBe('?source_type=pdf');
		expect(
			parseEvidenceQuery(serializeEvidenceQuery({ filterType: 'reference_csv', offset: 12 }))
		).toEqual({ filterType: 'reference_csv', offset: 12 });
	});
});

test.describe('evidence page ranges and facet counts', () => {
	test('computes the summary range with zero start for an empty total', () => {
		expect(getEvidencePageRange(0, 2, 2473, 0)).toEqual({ start: 1, end: 2 });
		expect(getEvidencePageRange(50, 50, 120, 0)).toEqual({ start: 51, end: 100 });
		expect(getEvidencePageRange(100, 50, 120, 0)).toEqual({ start: 101, end: 120 });
		expect(getEvidencePageRange(0, 0, 0, 0)).toEqual({ start: 0, end: 0 });
		expect(getEvidencePageRange(0, 0, 2473, 0)).toEqual({ start: 1, end: 0 });
	});

	test('keeps the pagination range offset plus one on empty totals', () => {
		expect(getEvidencePageRange(0, 50, 2473, 1)).toEqual({ start: 1, end: 50 });
		expect(getEvidencePageRange(50, 50, 120, 51)).toEqual({ start: 51, end: 100 });
		expect(getEvidencePageRange(0, 12, 0, 1)).toEqual({ start: 1, end: 0 });
	});

	test('sorts global facet counts and computes the All total without inventing one', () => {
		expect(getEvidenceFacetCounts(null, '', 2473)).toEqual({ entries: [], all: 2473 });
		expect(getEvidenceFacetCounts(null, 'pdf', 2473)).toEqual({ entries: [], all: null });
		expect(
			getEvidenceFacetCounts(
				{ pdf: 1306, html: 597, reference_csv: 460, markdown: 110 },
				'',
				2473
			)
		).toEqual({
			entries: [
				['pdf', 1306],
				['html', 597],
				['reference_csv', 460],
				['markdown', 110]
			],
			all: 2473
		});
		expect(getEvidenceFacetCounts({ html: 2, pdf: 2, markdown: 1 }, 'pdf', 9)).toEqual({
			entries: [
				['html', 2],
				['pdf', 2],
				['markdown', 1]
			],
			all: 5
		});
		expect(getEvidenceFacetCounts({}, 'pdf', 1306)).toEqual({ entries: [], all: 0 });
	});
});

test.describe('evidence display formatting', () => {
	test('formats evidence kinds with an explicit missing literal', () => {
		expect(formatEvidenceKind('reference_csv', 'unknown')).toBe('reference csv');
		expect(formatEvidenceKind('guideline_pdf', 'Not provided')).toBe('guideline pdf');
		expect(formatEvidenceKind('pdf', 'Not provided')).toBe('pdf');
		expect(formatEvidenceKind('', 'Not provided')).toBe('');
		expect(formatEvidenceKind(null, 'Not provided')).toBe('Not provided');
		expect(formatEvidenceKind(undefined, 'unknown')).toBe('unknown');
	});

	test('resolves display names with explicit field order, matching and fallback', () => {
		const listFields = ['display_label', 'canonical_label', 'logical_name', 'source'] as const;
		const detailFields = ['display_label', 'canonical_label', 'logical_name', 'id'] as const;

		expect(
			getEvidenceDisplayName(
				{ display_label: 'Display', canonical_label: 'Canonical' },
				{ fields: listFields, match: 'truthy', fallback: 'Unknown source' }
			)
		).toBe('Display');
		expect(
			getEvidenceDisplayName(
				{ display_label: null, canonical_label: 'Canonical', logical_name: 'Logical' },
				{ fields: listFields, match: 'truthy', fallback: 'Unknown source' }
			)
		).toBe('Canonical');
		expect(
			getEvidenceDisplayName(
				{ display_label: '', canonical_label: '', logical_name: '', source: 'pdfs/lipid.pdf' },
				{ fields: listFields, match: 'truthy', fallback: 'Unknown source' }
			)
		).toBe('pdfs/lipid.pdf');
		expect(
			getEvidenceDisplayName(
				{ display_label: null, canonical_label: null, logical_name: null, source: '' },
				{ fields: listFields, match: 'truthy', fallback: 'Unknown source' }
			)
		).toBe('Unknown source');

		expect(
			getEvidenceDisplayName(
				{ display_label: null, canonical_label: 'Canonical', id: 'abcdefghijklmnopqrstuvwxyz' },
				{ fields: detailFields, match: 'truthy', idPrefixLength: 16, fallback: 'Indexed chunk' }
			)
		).toBe('Canonical');
		expect(
			getEvidenceDisplayName(
				{ id: 'abcdefghijklmnopqrstuvwxyz' },
				{ fields: detailFields, match: 'truthy', idPrefixLength: 16, fallback: 'Indexed chunk' }
			)
		).toBe('abcdefghijklmnop');
		expect(
			getEvidenceDisplayName(
				{ id: '' },
				{ fields: detailFields, match: 'truthy', idPrefixLength: 16, fallback: 'Indexed chunk' }
			)
		).toBe('Indexed chunk');
		expect(
			getEvidenceDisplayName(
				{},
				{ fields: detailFields, match: 'truthy', idPrefixLength: 16, fallback: 'Indexed chunk' }
			)
		).toBe('Indexed chunk');
	});

	test('keeps nullish source-label resolution distinct from truthy display names', () => {
		const fields = ['logical_name', 'canonical_label'] as const;
		expect(
			getEvidenceDisplayName(
				{ logical_name: '', canonical_label: 'Canonical' },
				{ fields, match: 'nullish', fallback: 'Display' }
			)
		).toBe('');
		expect(
			getEvidenceDisplayName(
				{ logical_name: null, canonical_label: 'Canonical' },
				{ fields, match: 'nullish', fallback: 'Display' }
			)
		).toBe('Canonical');
		expect(
			getEvidenceDisplayName(
				{ logical_name: null, canonical_label: null },
				{ fields, match: 'nullish', fallback: 'Display' }
			)
		).toBe('Display');
		expect(
			getEvidenceDisplayName({}, { fields, match: 'nullish', fallback: 'Display' })
		).toBe('Display');
	});

	test('formats PDF page location only for PDF chunks', () => {
		expect(getEvidenceLocation({ source_type: 'pdf', page: 4 }, 'Not provided')).toBe(
			'PDF page 4'
		);
		expect(getEvidenceLocation({ source_type: 'pdf', page: 0 }, 'Not provided')).toBe(
			'PDF page 0'
		);
		expect(getEvidenceLocation({ source_type: 'html', page: 1 }, 'Not provided')).toBe(
			'Not provided'
		);
		expect(getEvidenceLocation({ source_type: 'markdown', page: null }, 'Not provided')).toBe(
			'Not provided'
		);
		expect(getEvidenceLocation({ source_type: 'pdf', page: null }, 'Not provided')).toBe(
			'Not provided'
		);
		expect(getEvidenceLocation({ source_type: 'pdf' }, 'Not provided')).toBe('Not provided');
		expect(getEvidenceLocation({ source_type: 'pdf', page: 4 }, '')).toBe('PDF page 4');
		expect(getEvidenceLocation({ source_type: 'html', page: 1 }, '')).toBe('');
		expect(
			getEvidenceLocation({ source_type: 'pdf' }, 'Not provided', { normalizePage: false })
		).toBe('PDF page undefined');
		expect(
			getEvidenceLocation(
				{ source_type: 'pdf', page: null },
				'Not provided',
				{ normalizePage: false }
			)
		).toBe('Not provided');
	});

	test('formats the basename of a recorded source path', () => {
		expect(getEvidenceSourceFile({ source: 'guidelines/lipid.pdf' })).toBe('lipid.pdf');
		expect(getEvidenceSourceFile({ source: 'source.pdf' })).toBe('source.pdf');
		expect(getEvidenceSourceFile({ source: '' })).toBe('');
		expect(getEvidenceSourceFile({ source: null })).toBe('');
		expect(getEvidenceSourceFile({})).toBe('');
		expect(getEvidenceSourceFile({ source: 'dir/' })).toBe('dir/');
	});
});
