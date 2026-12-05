# OpenShelf Discovery & Verification Engine v5.1.1

## Package contents
- `openshelf-engine.mjs` — integrated multilingual discovery engine
- `.github/workflows/coverage.yml` — GitHub Actions workflow
- `README.md` — setup and interpretation notes

## Important: preserve your catalog
This package intentionally does **not** include `books.csv`. Keep your existing 56-book multilingual regression catalog (30 Bengali + 26 international books across 11 languages). Do not replace it.

## Install on GitHub
1. In your OpenShelf repository, replace the root file `openshelf-engine.mjs` with this package's file.
2. Replace `.github/workflows/coverage.yml` with the workflow file in this package. Create the folders if they do not exist.
3. Commit the changes.
4. Open: https://github.com/tamimhasansiyam-coder/OpenShelf/actions/workflows/coverage.yml
5. Tap **Run workflow** → **Run workflow**.
6. When complete, open the run and download artifact `openshelf-discovery-verification-v5-1-1`.

## Optional Google Books API key
Google Books may return HTTP 429 due to unauthenticated quota/rate limits. The workflow supports an optional GitHub Actions secret:
- Name: `GOOGLE_BOOKS_API_KEY`
- Value: your own Google Books API key

The engine still runs without it. After repeated 429 responses it stops querying Google Books for that run, rather than continuing to hammer the endpoint.

## v5.1.1 changes
- Tracks actual HTTP attempts, successes, errors, retries, throttles, timeouts and skipped calls separately.
- Uses bounded exponential backoff and honors `Retry-After` for HTTP 429.
- Stops Google Books requests after repeated throttling.
- Uses lower retry pressure for Gutendex and a circuit breaker after repeated failures.
- Adds language-aware candidate rejection and improved Unicode normalization.
- Rejects likely contents/index/chapter/volume pages.
- Keeps the same five discovery sources and integrated multilingual catalog workflow.
- Keeps default-deny: no candidate is automatically approved.

## Output files
- `results.json`
- `results.csv`
- `coverage-report.md`

## Interpretation and legal safeguards
The engine is a discovery and metadata-matching tool, not a legal clearance or full-text verification system.
- `strong`, `possible`, and `weak` describe metadata matching only.
- An Open Library Work or Edition record does not prove that a complete book can be read.
- An Internet Archive item may be lending-only or otherwise restricted.
- A Google Books preview is not equivalent to full-text access.
- A Wikisource search result does not prove that the text is complete or proofread.
- Public-domain status can vary by country and author death date.
- All records remain `reader_approved: false`; rights/access review must happen separately.

## CSV requirements
Expected headers include at least:
`title,author,language`

Optional columns such as `id`, `book_id`, and `category` are accepted. The engine reads the existing `books.csv`; it does not modify it.
