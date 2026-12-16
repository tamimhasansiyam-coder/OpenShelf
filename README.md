# OpenShelf

**A multilingual book discovery and metadata-matching engine.**

OpenShelf searches multiple public book and text catalogs, normalizes multilingual metadata, compares candidate records against a catalog you provide, and organizes the results for human review.

It is designed to help answer a discovery question:

> Where might a matching edition or catalog record for this book be found?

It does **not** determine whether a copy is legally reusable, whether a source's terms permit a particular use, or whether a complete readable text is available.

---

## At a glance

- **Engine:** JavaScript (Node.js, ES modules)
- **Input:** UTF-8 CSV catalog
- **Sources:** Internet Archive, Open Library, Project Gutenberg, Wikisource, and Google Books
- **Matching:** title variants, author evidence, language evidence, and candidate scoring
- **Output:** JSON, CSV review queues, and a Markdown coverage report
- **Review model:** automated discovery, human decision

## How it works

```text
Your CSV catalog
      |
      v
Normalize titles, authors, and language metadata
      |
      v
Search configured catalog sources
      |
      v
Collect candidate records
      |
      v
Compare title + author + language evidence
      |
      v
Rank and classify candidates
      |
      v
JSON / CSV results + human review queues
```

The engine searches sources in a defined order. Google Books is queried last and is skipped for a book when an earlier source has already produced a Strong or Possible candidate. Requests are rate-limited per source, and successful responses can be cached between runs.

## Repository contents

| File | Purpose |
|---|---|
| `openshelf-engine.mjs` | Discovery, normalization, matching, and report-generation engine |
| `books.csv` | Example input catalog |
| `test/engine.test.mjs` | Automated unit tests for normalization, matching, and CSV parsing |
| `.github/workflows/test.yml` | Runs syntax checks and unit tests on pushes and pull requests |
| `.github/workflows/coverage.yml` | Manually triggered integrated discovery workflow |

Generated result files are written to the working directory when the engine runs.

## Requirements

- Node.js **18 or later** (the engine uses the built-in Fetch API).
- Internet access to query the configured catalog services.
- A UTF-8 CSV file with the required columns.

The engine uses Node.js built-in modules and does not require an npm package installation.

## Run locally

1. Install Node.js 18 or later.
2. Clone this repository and open a terminal in the repository directory.
3. Keep the input CSV in UTF-8 format. The default input file is `books.csv`.
4. Run:

```bash
node openshelf-engine.mjs
```

To use a different CSV file:

```bash
node openshelf-engine.mjs path/to/your-catalog.csv
```

The engine writes these files into the current working directory:

- `results.json` — run summary, source health, book-level summaries, and candidate records.
- `results.csv` — combined candidate records.
- `coverage-report.md` — coverage and source-health report.
- `review-strong.csv` — Strong candidates for human review.
- `review-possible.csv` — Possible candidates for human review.

A run exits with a non-zero status if every attempted source fails. Individual source errors are reported in the coverage data and console output.

### Run automated tests

The unit tests use Node.js's built-in test runner and do not make network requests:

```bash
node --test
```

GitHub Actions runs the same tests automatically on pushes to `main` and on pull requests.

## Input CSV

The following columns are required:

| Column | Description |
|---|---|
| `title` | Primary title to search |
| `author` | Expected author or creator |
| `language` | Language code or recognized language name |

Optional columns supported by the engine:

`id`, `titleLatin`, `alternative_titles`, `author_aliases`, `category`, `edition_year`, `source`, `identifier`, `source_url`, `edition_ok`, `rights_ok`, `terms_ok`, `browser_ok`, `pdfjs_ok`, `notes`.

Separate multiple title alternatives and author aliases with a vertical bar (`|`).

Example:

```csv
title,author,language
বর্ণপরিচয়,ঈশ্বরচন্দ্র বিদ্যাসাগর,bn
Pride and Prejudice,Jane Austen,en
```

Keep the CSV encoded as UTF-8. Bengali vowel signs and conjuncts are preserved during text normalization.

## Matching and review labels

The engine evaluates candidate records using title, author, and language evidence.

| Label | Meaning |
|---|---|
| **Strong** | High-confidence metadata match under the engine's current rules |
| **Possible** | A plausible match that needs closer human inspection |
| **Weak** | Limited or incomplete evidence |
| **Reject** | A known author or language mismatch under the current rules |

These labels are discovery priorities, not proof that two records refer to the same edition. In particular, a title match does not establish edition identity.

### Multilingual handling

- Normalization preserves Unicode combining marks, including Bengali vowel signs and conjuncts.
- The engine can compare configured language codes and common language names.
- An author name in a different writing system may be marked **unverifiable** rather than incorrectly treated as a mismatch.
- Primary, Latin-script, and alternative title fields can all contribute to candidate matching.

## Data sources

The engine currently queries:

- [Internet Archive](https://archive.org/) — restricted to records marked as texts.
- [Open Library](https://openlibrary.org/) — book catalog search.
- [Project Gutenberg](https://www.gutenberg.org/) — public-domain ebook catalog.
- [Wikisource](https://wikisource.org/) — multilingual source-text catalog.
- [Google Books](https://books.google.com/) — optional final-stage discovery source.

Availability, metadata quality, API behavior, rate limits, and coverage vary by source. A failed or empty response does not prove that a book is unavailable elsewhere.

## Configuration

| Setting | Default / behavior |
|---|---|
| Input file | `books.csv` |
| Request timeout | 22 seconds |
| Retries | 2 |
| Worker concurrency | 3 |
| Title queries per book | Up to 3 |
| Results per source query | Up to 20 |
| Cache | Enabled in `.cache` unless disabled |

### Google Books API key (optional)

Without an API key, the engine applies a small Google Books request cap. Supplying `GOOGLE_BOOKS_API_KEY` raises the configured cap.

Linux/macOS:

```bash
GOOGLE_BOOKS_API_KEY="your-key" node openshelf-engine.mjs
```

PowerShell:

```powershell
$env:GOOGLE_BOOKS_API_KEY = "your-key"
node openshelf-engine.mjs
```

Do not commit API keys or other secrets to the repository. Use a local environment variable or a GitHub Actions repository secret.

To disable the response cache for a run:

```bash
NO_CACHE=1 node openshelf-engine.mjs
```

PowerShell:

```powershell
$env:NO_CACHE = "1"
node openshelf-engine.mjs
```

## Responsible-use boundary

OpenShelf is a **discovery and metadata-matching tool**, not a rights-clearance system, legal assessment, or full-text verification service.

The engine deliberately keeps these fields false:

- `rights_verified`
- `terms_verified`
- `full_text_verified`
- `reader_approved`

A Strong or Possible result must still be reviewed. Before distributing, displaying, downloading, or otherwise using a text, independently check the exact edition, rights status, source terms, and actual full-text availability. Publicly searchable metadata is not permission to reuse a work.

## Current scope and limitations

- Search and matching quality depend on the metadata returned by external services.
- Transliteration and cross-script author identity cannot always be verified automatically.
- Candidate scores are ranking signals, not calibrated probabilities.
- Edition, translation, publication, and rights checks require additional evidence and human review.
- External APIs may change, throttle requests, or become temporarily unavailable.

## Development notes

The current engine version is **v5.1.2**. The README describes the behavior implemented in `openshelf-engine.mjs`; workflow-specific triggers and secrets should be checked in the repository's actual GitHub Actions configuration before changing automation.

Contributions and reproducible bug reports are welcome. Include a minimal input example, expected behavior, actual behavior, and relevant source response details. Never include API keys or private credentials.

---

**OpenShelf — discover carefully, verify before you trust.**
