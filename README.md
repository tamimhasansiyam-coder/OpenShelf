# OpenShelf Discovery & Verification Engine v5.1.0

This package upgrades the discovery script and GitHub Actions workflow. It expects your existing `books.csv` in the repository root.

## Important: keep your current catalog
Do **not** replace your existing `books.csv` with a smaller sample. Keep the existing 56-book multilingual regression catalog intact.

## Files
- `openshelf-engine.mjs` — integrated search and candidate-quality engine
- `.github/workflows/coverage.yml` — manual GitHub Actions workflow

## Installation on GitHub Mobile
1. Open your `tamimhasansiyam-coder/OpenShelf` repository.
2. Open `openshelf-engine.mjs` in the repository root. If it exists, choose Edit and replace its full contents with the package file. If it does not exist, create it in the root.
3. Open `.github/workflows/coverage.yml` and replace its full contents with the package workflow.
4. Commit both changes to `main`.
5. Open the Actions tab and run **OpenShelf Integrated Discovery and Verification**.
6. Download the artifact `openshelf-discovery-verification-v5-1`.

Direct Actions page:
https://github.com/tamimhasansiyam-coder/OpenShelf/actions

## Output files
- `results.json`: full machine-readable result, book summaries, candidates and source health
- `results.csv`: one row per discovered candidate
- `coverage-report.md`: readable summary and verification policy

## What v5.1 improves
- Unicode-aware title/author matching across scripts
- Separate title and author match signals
- Rejects obvious chapter/volume/index/summary-style false positives
- Controlled concurrency and conservative source request rates
- Bounded retries and Retry-After handling for temporary rate limits
- Distinguishes metadata, advertised formats, previews and unverified access evidence
- Keeps the default-deny policy: no automatic Reader approval

## Critical limitation
This is a discovery and evidence-collection engine, not an automated legal decision-maker. It does not independently prove that a complete text is accessible or that redistribution is permitted. It deliberately sets `reader_approved` to `false` for every candidate. A human review must confirm exact edition, complete text, access restrictions, license, attribution, applicable territory and source terms before enabling the OpenShelf Reader.

The engine queries public APIs and may encounter API outages, indexing gaps, rate limits, or language-specific search limitations. A missing result does not prove a book is unavailable.
