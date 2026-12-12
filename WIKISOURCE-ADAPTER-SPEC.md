# Bangla Wikisource Search-Only Adapter Specification

**Version:** 1.1  
**Status:** Approved design draft; implementation not started  
**Target repository:** `tamimhasansiyam-coder/OpenShelf`  
**Target branch:** `main`

## 1. Scope

Add Bangla Wikisource (`bn.wikisource.org`) as a fifth, search-only catalog in a future implementation.

Wikisource records must open at their canonical source page using `fullurl`. They must not be routed to OpenShelf's PDF.js Reader, saved as offline files, or treated as downloadable files. WS-Export is out of scope for this adapter.

This document is a design specification only. It does not authorize changes to `app.js`, `reader.js`, `reader.html`, proxy code, or `license.js`.

## 2. Architecture and constraints

- Search-only integration. The only supported primary action is **Open at Source**.
- Use the MediaWiki Action API at `https://bn.wikisource.org/w/api.php`.
- Use one `action=query` request with `generator=search` to retrieve search results and page metadata together.
- Include `origin=*` for anonymous browser CORS requests.
- Reuse the existing `fetchJSON(url, timeout)` helper when implementation is authorized. Its current timeout default is 20 seconds.
- Cache successful normalized results in an in-memory `Map`, keyed by normalized query and language. Do not cache timeouts, HTTP errors, malformed responses, or rate-limit responses.
- Do not introduce a proxy, paid API, API key, framework, or build step.
- Do not change duplicate matching: only ISBN and Internet Archive identifier may merge records across catalogs. Wikisource page IDs are source-local identifiers, not cross-catalog duplicate keys.
- Skip Wikisource entirely when the selected language is English (`eng`); make zero Wikisource network requests in that case.

## 3. MediaWiki API contract

### Request

Use `URLSearchParams` or equivalent safe query encoding; do not concatenate unescaped user input.

```text
GET https://bn.wikisource.org/w/api.php
  ?action=query
  &generator=search
  &gsrsearch=intitle:<ENCODED_QUERY>
  &gsrnamespace=0
  &gsrlimit=20
  &prop=info|categories|extracts
  &inprop=url
  &cllimit=max
  &exintro=1
  &explaintext=1
  &exchars=180
  &format=json
  &origin=*
```

Notes:

- `gsrsearch` is the generator search expression. Use the `intitle:` prefix to reduce full-text false positives.
- `gsrnamespace=0` restricts search results to main-namespace pages.
- `prop=info|categories|extracts` requests canonical page URL, categories, and a short plain-text introduction.
- `inprop=url` requests `fullurl`; `cllimit=max` requests as many categories as the API permits for the page.
- The API may return fewer than `gsrlimit` results.
- MediaWiki continuation is possible. If a response includes a `continue` object, a later request must pass its continuation parameters unchanged. Do not treat the first page as exhaustive. Initial adapter implementation may use the first page only, but must not claim exhaustive search. Pagination can be added later without changing the record contract.
- A missing page, missing `fullurl`, malformed `query.pages`, or missing categories must be handled without throwing away results from other catalogs.

### Optional fallback search

Only if the `intitle:` query returns zero results and the query contains Bengali text, an unprefixed search may be attempted as a secondary discovery pass. It must be clearly lower-ranked and must not promote full-text-only matches to verified book records. The fallback must not run automatically after a successful title search.

### Timeout and HTTP handling

- Set an explicit 15–20 second timeout using `AbortController` (prefer reuse of `fetchJSON`).
- Treat HTTP 429 and 5xx as provider failures; do not retry aggressively.
- A Wikisource failure must not prevent the other four catalogs from rendering.
- Empty results are not provider failures.
- Do not cache failed responses.

## 4. Page metadata and people extraction

### Category normalization

- Read category names from MediaWiki category objects' `title` field.
- Strip the `বিষয়শ্রেণী:` namespace prefix for classification and display.
- Normalize strings with Unicode NFC.
- Keep the original category names available in the normalized record.

### Author and translator categories

Recognize category suffixes:

- `রচিত` → author
- `অনূদিত` → translator

When extracting a person name, remove the matching suffix and a trailing parenthetical lifespan such as `(১৮৮৭–১৯২৩)`, `(1887–1923)`, or equivalent hyphen/en-dash/em-dash forms. Deduplicate names while preserving first-seen order.

Expose:
- `authors: string[]`
- `translators: string[]`
- `author: string` — UI compatibility field, created by joining author names with `, `; empty string when none are found.

Do not infer an author from the page title or free-text extract. Missing person categories mean missing metadata, not an error.

## 5. Page classification and ranking

Classification is metadata for search presentation. It is not a copyright decision.

### Independent fields

Keep these concepts separate:

- `pageType`: structural classification (`edition`, `work`, `subpage`, `disambiguation`, or `unverified`).
- `readerReady`: true only when the exact page has the `পাঠকের জন্য প্রস্তুত` category.
- `publicDomainCategory`: true only when an explicitly recognized Public Domain category is present.
- `rightsVerified`: false by default. It may only be true when an exact edition is independently approved in the rights registry; it must never be derived from categories alone.

### Classification rules

1. If categories include `দ্ব্যর্থতা নিরসন পাতা` or `উইকিউপাত্ত ভিত্তিক তালিকা`, classify as `disambiguation`.
2. If required categories are absent, classify as `unverified` unless a more certain structural type is independently established. Missing categories must never imply verification.
3. If the page has `পাঠকের জন্য প্রস্তুত`, has a recognized Public Domain category, and its title has no slash, classify as `edition`.
4. If the title contains a slash, classify as `subpage`, except for an exact entry in the curated full-work subpage exception list.
5. Other main-namespace root pages classify as `work`.

Recognized Public Domain category names for ranking metadata:
- `পাবলিক ডোমেইন পুরাতন`
- `পাবলিক ডোমেইন ভারত`
- `পাবলিক ডোমেইন পুরাতন-৮০-১৯২৩`

These category names are ranking and review signals only. They do not authorize Reader access or offline saving.

### Curated full-work subpage exceptions

Do not use extract character count, byte count, or page size as proof that a subpage contains a complete work. Maintain an explicit, reviewable exception list keyed by exact normalized page title.

Initial known exception:
- `সুকুমার সমগ্র রচনাবলী (প্রথম খণ্ড)/আবোল তাবোল`

A subpage not on the list remains a subpage and receives the lower subpage score. Add further exceptions only after manual full-text/structure verification.

### Suggested score modifiers

| Page classification | Modifier |
|---|---:|
| `edition` (reader-ready + recognized PD category) | +25 |
| `work` with a specific year/edition in title | +15 |
| General root `work` | +5 |
| `subpage` | -15 |
| `disambiguation` | -40 |
| `unverified` | -20 |

The exact title/author matching score remains the responsibility of the shared search-ranking layer. These modifiers must not override an exact title match without a documented reason.

## 6. Normalized book record

```js
{
  id: "wikisource:" + page.pageid,
  title: page.title,
  author: authors.join(", "),
  authors: [],
  translators: [],
  year: "",
  source: "wikisource",
  sourceLabel: "Bangla Wikisource",
  sourceUrl: page.fullurl,
  link: page.fullurl,
  language: "ben",
  pageId: page.pageid,
  categories: [],
  pageType: "unverified",
  readerReady: false,
  publicDomainCategory: false,
  rightsVerified: false,
  readerAvailable: false,
  downloadAvailable: false,
  description: page.extract || ""
}
```

The example is a schema, not a live page record. Extract year from the title only as display metadata; do not use it alone to determine copyright status. Use the application's existing Bengali language code (`ben`) for compatibility with the current language filter.

## 7. Failure isolation, language, cache, and duplicates

- Integrate as an independent provider in the existing search orchestration.
- Use `Promise.allSettled()` or the existing per-provider isolation pattern so one provider failure does not block the others.
- Keep the four existing catalogs' results and status updates functional if Wikisource times out, returns 429/5xx, or returns malformed JSON.
- For selected language `eng`, skip the adapter and make zero network calls.
- For `ben` or All, query Wikisource. Filter returned records using the existing language convention.
- Use an in-memory `Map` keyed by NFC-normalized, trimmed, case-normalized query plus selected language. Cache successful normalized result arrays only.
- Do not merge records using `pageId`, Wikisource title, or source URL. Cross-catalog duplicate keys remain ISBN and Internet Archive identifier only.

## 8. Actions and rights guardrails

- The primary action is **Open at Source**, linking to the API-provided `fullurl` on `bn.wikisource.org`.
- Do not route Wikisource records to `/reader`.
- Set `readerAvailable: false` and `downloadAvailable: false`.
- Do not use WS-Export PDF/EPUB URLs as Reader URLs or as guaranteed download links. Export generation may be slow and the tested endpoint did not provide the CORS behavior required by the current PDF.js Reader.
- A Public Domain category is not sufficient evidence for a rights approval.
- `license.js` remains default-deny. Exact source identifier, rights verification, terms verification, approved license, Reader compatibility, attribution, and ShareAlike requirements remain governed by the existing rights registry and policy.
- No automatic rights registry entries or approvals are created by search results.

## 9. Acceptance tests

1. Search `বর্ণপরিচয়`: the top Wikisource result is `বর্ণপরিচয় (প্রথম ভাগ, ১৮৭৬)`, classified as an edition, with author `ঈশ্বরচন্দ্র বিদ্যাসাগর`.
2. Search `গীতাঞ্জলি`: `গীতাঞ্জলি (১৯১৩)` ranks above the disambiguation page.
3. Search `সোনার তরী`: `সোনার তরী (১৮৯৩)` ranks above the disambiguation page.
4. Search `আবোল তাবোল`: preserve `সুকুমার সমগ্র রচনাবলী (প্রথম খণ্ড)/আবোল তাবোল` using the exact curated exception.
5. Search `চোখের বালি` and `নন্দিত নরকে`: `intitle:` query returns no full-text false-positive matches, consistent with the live benchmark.
6. Selected language `eng`: adapter is skipped and makes zero network calls.
7. Simulated timeout, HTTP 429, HTTP 5xx, and malformed JSON: the other four catalogs still render.
8. Missing or empty categories: record is not marked reader-ready, Public Domain, or rights-verified.
9. Multiple author/translator categories: preserve all unique names in first-seen order; strip trailing lifespan ranges.
10. Multiple editions of one work: preserve them as separate records.
11. API continuation response: do not claim exhaustive results when only the first page has been processed.
12. Every result with a valid `fullurl` opens the Wikisource source page; no result opens the Reader or claims a downloadable file.

## 10. Explicitly out of scope

- Changes to `app.js`, `reader.js`, `reader.html`, proxy code, or `license.js` while the Bengali 30-book Reader coverage pause remains active.
- PDF.js integration for Wikisource.
- WS-Export automation or direct download guarantees.
- Automatic copyright/terms approval from category names.
- Cross-catalog deduplication by Wikisource page ID or title.
- Paid APIs, server-side proxy, API keys, frameworks, and build tooling.
