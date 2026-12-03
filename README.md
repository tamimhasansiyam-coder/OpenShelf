# OpenShelf Discovery & Verification Engine 5.0.0

**Every Book. Every Language. Free to Read.**

## Files
- `books.csv` — the existing integrated multilingual regression catalog (56 records).
- `openshelf-engine.mjs` — unified discovery, candidate matching, source-health reporting, and rights/access gate.
- `.github/workflows/coverage.yml` — one manually triggered GitHub Actions workflow.

## Install
Replace the existing repository files with these files, preserving the workflow path:
`.github/workflows/coverage.yml`

Then open GitHub → Actions → **OpenShelf Discovery and Verification Engine** → Run workflow.

## Outputs
- `results.json` — detailed per-book and per-candidate records.
- `results.csv` — flat candidate review sheet.
- `coverage-report.md` — summary and source-health report.

## Important boundaries
This is a discovery and triage engine, not a global census of every published book. It searches the supplied catalog against public APIs. No match does not prove a book is unavailable.

Discovery, full-text access, copyright status, and permission to redistribute are separate questions. This engine deliberately approves zero books automatically. Every candidate must be checked for the exact edition, actual full-text access, territory, license, source terms, and redistribution rights before being offered as OpenShelf Reader-approved.

Google Books requests are serialized with a conservative delay and exponential backoff. Other sources have separate bounded concurrency. The workflow runs all languages and sources as one coordinated job.
