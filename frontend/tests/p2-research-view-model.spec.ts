import { test, expect } from '@playwright/test';
import {
	formatCatalogQuantity,
	formatCatalogStateLabel,
	formatRawReviewStatus,
	formatRecordUnit,
	getCatalogAvailabilityCopy,
	getReviewAuthorityLabel,
	getSortedCountEntries,
	getSplitBarPercent,
	parseCaseOrdinal
} from '../src/lib/utils/research-view-model';
import type { ResearchCatalogEntry } from '../src/lib/types';
import { datasetCatalogEntry } from './fixtures';

const entry = (overrides: Record<string, unknown> = {}) =>
	datasetCatalogEntry(overrides) as unknown as ResearchCatalogEntry;

test.describe('catalog quantity formatting', () => {
	test('formats list quantities with plural units and optional turns', () => {
		expect(formatCatalogQuantity(entry())).toBe('57 questions');
		expect(
			formatCatalogQuantity(
				entry({ record_unit: 'conversation', record_count: 15, turn_count: 30 })
			)
		).toBe('15 conversations · 30 turns');
		expect(
			formatCatalogQuantity(
				entry({ record_unit: 'conversation', record_count: 15, turn_count: null })
			)
		).toBe('15 conversations');
		expect(
			formatCatalogQuantity(entry({ record_unit: 'case', record_count: 8 }))
		).toBe('8 cases');
		expect(
			formatCatalogQuantity(entry({ record_unit: 'row', record_count: 471 }))
		).toBe('471 rows');
		expect(
			formatCatalogQuantity(entry({ record_unit: 'chunk', record_count: 5 }))
		).toBe('5 chunks');
		expect(
			formatCatalogQuantity(entry({ record_unit: 'case', record_count: 1 }))
		).toBe('1 cases');
		expect(
			formatCatalogQuantity(entry({ record_unit: 'question', record_count: 0 }))
		).toBe('0 questions');
	});

	test('preserves the list-side retrieval and missing-count literals', () => {
		expect(
			formatCatalogQuantity(
				entry({ kind: 'retrieval_index', record_count: null })
			)
		).toBe('Live inventory reference');
		expect(
			formatCatalogQuantity(entry({ kind: 'query_fixture', record_count: null }))
		).toBe('Count unavailable');
	});
});

test.describe('record unit formatting', () => {
	test('preserves singular raw unit at count 0, 1 and null', () => {
		expect(formatRecordUnit(entry({ record_unit: 'question', record_count: 0 }))).toBe(
			'question'
		);
		expect(formatRecordUnit(entry({ record_unit: 'question', record_count: 1 }))).toBe(
			'question'
		);
		expect(formatRecordUnit(entry({ record_unit: 'case', record_count: null }))).toBe(
			'case'
		);
		expect(formatRecordUnit(entry({ record_unit: 'chunk', record_count: null }))).toBe(
			'chunk'
		);
	});

	test('pluralizes at counts above one with the per-unit labels', () => {
		expect(formatRecordUnit(entry({ record_unit: 'question', record_count: 2 }))).toBe(
			'questions'
		);
		expect(
			formatRecordUnit(entry({ record_unit: 'conversation', record_count: 2 }))
		).toBe('conversations');
		expect(formatRecordUnit(entry({ record_unit: 'case', record_count: 2 }))).toBe(
			'cases'
		);
		expect(formatRecordUnit(entry({ record_unit: 'row', record_count: 2 }))).toBe(
			'rows'
		);
		expect(formatRecordUnit(entry({ record_unit: 'chunk', record_count: 2 }))).toBe(
			'chunks'
		);
	});
});

test.describe('catalog counts and split bars', () => {
	test('sorts count entries descending with stable ties and missing handling', () => {
		expect(getSortedCountEntries(null)).toEqual([]);
		expect(getSortedCountEntries(undefined)).toEqual([]);
		expect(getSortedCountEntries({})).toEqual([]);
		expect(getSortedCountEntries({ beta: 1, alpha: 3, gamma: 2 })).toEqual([
			['alpha', 3],
			['gamma', 2],
			['beta', 1]
		]);
		expect(getSortedCountEntries({ first: 2, second: 2 })).toEqual([
			['first', 2],
			['second', 2]
		]);
	});

	test('computes split bar percent against the max with a floor of 4 when non-empty', () => {
		expect(getSplitBarPercent(10, null)).toBe(0);
		expect(getSplitBarPercent(10, {})).toBe(0);
		expect(getSplitBarPercent(10, { a: 0, b: 0 })).toBe(0);
		expect(getSplitBarPercent(10, { a: 10, b: 20 })).toBe(50);
		expect(getSplitBarPercent(20, { a: 10, b: 20 })).toBe(100);
		expect(getSplitBarPercent(1, { a: 10, b: 20 })).toBe(5);
		expect(getSplitBarPercent(0, { a: 10, b: 20 })).toBe(4);
		expect(getSplitBarPercent(30, { a: 10, b: 20 })).toBe(150);
	});
});

test.describe('catalog case and availability formatting', () => {
	test('parses only safe non-negative case ordinals from the query string', () => {
		expect(parseCaseOrdinal('')).toBeNull();
		expect(parseCaseOrdinal('?case=1')).toBe(1);
		expect(parseCaseOrdinal('?case=0')).toBe(0);
		expect(parseCaseOrdinal('?case=01')).toBe(1);
		expect(parseCaseOrdinal('?case=1&case=2')).toBe(1);
		expect(parseCaseOrdinal('?case=-1')).toBeNull();
		expect(parseCaseOrdinal('?case=1.5')).toBeNull();
		expect(parseCaseOrdinal('?case=abc')).toBeNull();
		expect(parseCaseOrdinal('?case=%201')).toBeNull();
		expect(parseCaseOrdinal('?case=9007199254740992')).toBeNull();
	});

	test('maps each availability to its existing copy', () => {
		expect(getCatalogAvailabilityCopy('available')).toBe(
			'Current source bytes read successfully.'
		);
		expect(getCatalogAvailabilityCopy('inventory_reference')).toBe(
			'Live inventory is served by the existing document API; no second index client is opened.'
		);
		expect(getCatalogAvailabilityCopy('missing')).toBe(
			'The known source file is absent. The catalog does not create it or substitute another artifact.'
		);
		expect(getCatalogAvailabilityCopy('malformed')).toBe(
			'The known source exists but does not match its approved shape.'
		);
		expect(getCatalogAvailabilityCopy('unsupported')).toBe(
			'The known source exceeds an approved bound or cannot be projected safely.'
		);
	});

	test('formats raw review status and review authority labels', () => {
		expect(formatRawReviewStatus(null)).toBe('absent in raw row');
		expect(formatRawReviewStatus('human_reviewed')).toBe('human_reviewed');
		expect(formatRawReviewStatus('')).toBe('');

		expect(getReviewAuthorityLabel('manifest_declared_not_authenticated')).toBe(
			'manifest-declared, not authenticated'
		);
		expect(getReviewAuthorityLabel('not_assessed')).toBe('not assessed');
		expect(getReviewAuthorityLabel(null)).toBe('not assessed');
		expect(getReviewAuthorityLabel('other')).toBe('not assessed');
	});

	test('formats catalog list state labels', () => {
		expect(formatCatalogStateLabel(entry({ availability: 'inventory_reference' }))).toBe(
			'Inventory reference'
		);
		expect(formatCatalogStateLabel(entry({ availability: 'available' }))).toBe(
			'available'
		);
		expect(formatCatalogStateLabel(entry({ availability: 'missing' }))).toBe(
			'missing'
		);
	});
});
