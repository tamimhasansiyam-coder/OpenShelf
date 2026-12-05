# OpenShelf Discovery and Verification Engine v5.1.2

## Setup
1. Keep `books.csv` unchanged.
2. Replace `openshelf-engine.mjs` in the repository root with this file.
3. Run the existing GitHub Actions workflow. No workflow change is required.
4. Optional: add a `GOOGLE_BOOKS_API_KEY` secret and pass it as an environment variable. The Google Books cap rises from 4 to 300 requests.
5. Optional: pass a different CSV path as the first argument. Set `NO_CACHE=1` to disable the `.cache` folder.

## Required CSV columns
`title,author,language`

Optional: `id,titleLatin,alternative_titles,author_aliases,category,edition_year,source,identifier,source_url,edition_ok,rights_ok,terms_ok,browser_ok,pdfjs_ok,notes`. Separate aliases and alternative titles with `|`.

## v5.1.2 fixes
- Text normalization keeps Bengali vowel signs and conjuncts. The earlier build split Bengali words into fragments.
- Bengali author against Latin candidate author is now "unverifiable", not "mismatch". The earlier build rejected these records.
- Language names (Bengali, English, and others) and multi-value fields (`eng;ben`) are recognized. Unrecognized codes give "unknown", not "mismatch".
- Every title variant is searched and matched: `title`, `titleLatin`, `alternative_titles`. The earlier build used only the first.
- Subtitles, parentheses, leading articles, and multi-author lists are handled. Wikisource subpages stay weak.
- Exact title with missing or unverifiable author is always Possible, as the earlier README stated.
- Internet Archive search is limited to texts.
- One rate limit per source, shared by all workers. HTTP 429 honors Retry-After, then disables the source after repeated 429s.
- Google Books runs last and only for books with no Strong or Possible candidate.
- Responses are cached in `.cache`, so reruns do not repeat requests.
- Output order is fixed. Candidates are sorted by quality and score. Each book lists its best candidate.
- The report lists books with no Strong or Possible candidate and sources with no successful response. The run exits with code 1 when every source fails.

## Important
This is discovery and metadata matching only. It is not legal clearance or full-text verification. Reader approval is always zero. `rights_verified`, `terms_verified`, `full_text_verified`, and `reader_approved` stay false.

## Outputs
`results.json`, `results.csv`, `coverage-report.md`, `review-strong.csv`, `review-possible.csv`.
