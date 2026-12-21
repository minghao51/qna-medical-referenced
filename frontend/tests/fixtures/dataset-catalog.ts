export const REVISION_A = 'a'.repeat(64);
export const REVISION_B = 'b'.repeat(64);
export const REVISION_C = 'c'.repeat(64);

export function datasetCatalogEntry(overrides: Record<string, unknown> = {}) {
	return {
		catalog_id: 'golden-all',
		label: 'Golden queries — all',
		kind: 'query_fixture',
		availability: 'available',
		availability_reason: null,
		origin_ref: 'tests/fixtures/golden_queries_all.json',
		revision_sha256: REVISION_A,
		record_unit: 'question',
		record_count: 57,
		turn_count: null,
		split_counts: { regression: 17, test: 23, dev: 17 },
		label_confidence_counts: { high: 43, medium: 14 },
		raw_review_status_counts: null,
		review_status_missing_count: 57,
		review_authority: 'not_assessed',
		case_projection: 'available',
		inventory_ref: null,
		...overrides
	};
}

export function datasetCatalogEntries() {
	return [
		datasetCatalogEntry(),
		datasetCatalogEntry({
			catalog_id: 'golden-expanded',
			label: 'Golden queries — expanded',
			origin_ref: 'tests/fixtures/golden_queries_expanded.json',
			record_count: 54,
			split_counts: { regression: 17, test: 23, dev: 14 },
			label_confidence_counts: { high: 40, medium: 14 }
		}),
		datasetCatalogEntry({
			catalog_id: 'golden-comprehensive',
			label: 'Golden queries — comprehensive',
			record_count: 35
		}),
		datasetCatalogEntry({
			catalog_id: 'golden-diverse',
			label: 'Golden queries — diverse',
			record_count: 20
		}),
		datasetCatalogEntry({
			catalog_id: 'golden-original',
			label: 'Golden queries — original',
			record_count: 21
		}),
		datasetCatalogEntry({
			catalog_id: 'golden-conversations',
			label: 'Golden conversations',
			kind: 'conversation_fixture',
			record_unit: 'conversation',
			record_count: 15,
			turn_count: 30,
			split_counts: null,
			label_confidence_counts: null,
			review_status_missing_count: null,
			origin_ref: 'tests/fixtures/golden_conversations.json'
		}),
		datasetCatalogEntry({
			catalog_id: 'd11-review',
			label: 'D11 frozen review set',
			kind: 'review_dataset',
			record_unit: 'case',
			record_count: 8,
			split_counts: { answerable: 7, unanswerable: 1 },
			label_confidence_counts: null,
			raw_review_status_counts: { human_reviewed: 8 },
			review_status_missing_count: 0,
			review_authority: 'manifest_declared_not_authenticated',
			case_projection: 'summary_only',
			origin_ref: 'data/evals/review/dataset.json'
		}),
		datasetCatalogEntry({
			catalog_id: 'lab-reference',
			label: 'LabQAR reference ranges',
			kind: 'reference_csv',
			record_unit: 'row',
			record_count: 471,
			split_counts: null,
			label_confidence_counts: null,
			review_status_missing_count: null,
			case_projection: 'unavailable',
			origin_ref: 'data/raw/LabQAR/reference_ranges.csv'
		}),
		datasetCatalogEntry({
			catalog_id: 'd11-index',
			label: 'D11 retrieval index',
			kind: 'retrieval_index',
			availability: 'inventory_reference',
			record_unit: 'chunk',
			record_count: null,
			split_counts: null,
			label_confidence_counts: null,
			review_status_missing_count: null,
			case_projection: 'unavailable',
			origin_ref: 'data/chroma-d11',
			inventory_ref: '/documents'
		})
	];
}

export function datasetOverlapFixture() {
	return {
		left_catalog_id: 'golden-all',
		left_revision: REVISION_A,
		right_catalog_id: 'golden-expanded',
		right_revision: REVISION_C,
		method: 'exact_stored_query_text',
		left_unique_query_count: 57,
		right_unique_query_count: 54,
		intersection_unique_query_count: 54,
		normalization: 'none',
		near_duplicate_status: 'not_assessed'
	};
}

export function datasetCatalogResponse(overrides: Record<string, unknown> = {}) {
	return {
		datasets: datasetCatalogEntries(),
		overlap: [datasetOverlapFixture()],
		...overrides
	};
}

export function datasetCaseFixture(overrides: Record<string, unknown> = {}) {
	return {
		locator: { revision_sha256: REVISION_A, source_ordinal: 0 },
		source_case_id: null,
		question: 'What is the LDL-C target for secondary prevention?',
		expected_keywords: ['LDL-C', 'secondary', 'prevention', '1.8', 'mmol'],
		expected_source_labels: ['lipid_management_guideline'],
		split: 'regression',
		difficulty: 'medium',
		query_category: 'anchor',
		source_family: 'lipid',
		topic: 'targets',
		label_confidence: 'high',
		raw_review_status: null,
		normalized_review_status: null,
		stored_turns: null,
		...overrides
	};
}

function defaultCaseItems(revision: string) {
	const firstCase = datasetCaseFixture();
	return [
		firstCase,
		{
			...firstCase,
			locator: { revision_sha256: revision, source_ordinal: 1 },
			question: 'What if the patient also has diabetes?',
			expected_keywords: ['diabetes', 'risk'],
			expected_source_labels: ['lipid_management_guideline'],
			difficulty: 'hard'
		},
		...Array.from({ length: 55 }, (_, index) => ({
			...firstCase,
			locator: { revision_sha256: revision, source_ordinal: index + 2 },
			question: `Stored fixture question ${index + 3}`,
			expected_keywords: ['term'],
			expected_source_labels: ['source']
		}))
	];
}

export function datasetCasePage(revision: string, overrides: Record<string, unknown> = {}) {
	const { items = defaultCaseItems(revision), ...rest } = overrides;
	const caseItems = items as unknown[];
	return {
		catalog_id: 'golden-all',
		revision_sha256: revision,
		total: caseItems.length,
		offset: 0,
		limit: 100,
		...rest,
		items: caseItems
	};
}
