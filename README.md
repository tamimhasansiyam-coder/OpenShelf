# OpenShelf Discovery and Verification Engine v5.1.2

## Setup
1. Keep the existing `books.csv` (the 56-book catalog) unchanged.
2. Replace the repository-root `openshelf-engine.mjs` with the included file.
3. Replace `.github/workflows/coverage.yml` with the included workflow.
4. Commit both files, then run the GitHub Actions workflow manually.

## Required CSV columns
`title,author,language`

Optional columns: `id,titleLatin,alternative_titles,author_aliases,category,edition_year,source,identifier,source_url,edition_ok,rights_ok,terms_ok,browser_ok,pdfjs_ok,notes`. Separate author aliases with `|`; only verified alternate spellings/transliterations should be entered.

## v5.1.2 improvements
- Substring-only title matches cannot become Strong or Possible.
- Strong requires an exact normalized title and author match when an author is supplied; optional verified `author_aliases` can capture alternate spellings/transliterations. Exact-title candidates with missing author metadata remain Possible for manual review.
- Known author/language mismatches are rejected.
- Normalizes Unicode, punctuation, whitespace, and common language-code aliases.
- Separates Strong and Possible candidates into manual-review CSV files.
- Reports candidate-level and book-level coverage separately.
- Tracks source attempts, successes, errors, timeouts, HTTP 429s, skipped requests, and candidate counts.
- Google Books is capped at four requests and disabled after HTTP 429.

## Important
This is a discovery and metadata-matching pass, not legal clearance or full-text verification. Reader approval is always zero. `rights_verified`, `terms_verified`, `full_text_verified`, and `reader_approved` remain false. No DRM, lending, or access restrictions are bypassed.

## Outputs
`results.json`, `results.csv`, `coverage-report.md`, `review-strong.csv`, `review-possible.csv`.
