import fs from "node:fs/promises";

const CONFIG = {
  version: "5.1.0",
  input: "books.csv",
  outputs: {
    json: "results.json",
    csv: "results.csv",
    report: "coverage-report.md"
  },
  timeoutMs: 25000,
  retries: 3,
  retryBaseMs: 900,
  bookConcurrency: 2,
  sourceDelayMs: {
    internet_archive: 450,
    open_library: 350,
    gutenberg: 900,
    google_books: 2200,
    wikisource: 450
  },
  userAgent: "OpenShelfDiscoveryEngine/5.1.0 (open-source research project)"
};

const SOURCES = ["internet_archive", "open_library", "gutenberg", "google_books", "wikisource"];
const CSV_FIELDS = [
  "book_id", "book_title", "book_author", "language", "candidate_source",
  "candidate_title", "candidate_author", "match_quality", "title_match",
  "author_match", "match_score", "edition_evidence", "access_evidence",
  "access_status", "rights_status", "reader_approved", "candidate_url",
  "identifier", "evidence_note", "checked_at"
];

const stats = Object.fromEntries(SOURCES.map(name => [name, {
  requests: 0, success: 0, errors: 0, candidates: 0, skipped: 0
}]));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function normalize(value = "") {
  return String(value)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[’‘ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(value) {
  return new Set(normalize(value).split(" ").filter(token => token.length > 1));
}

function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const token of A) if (B.has(token)) common++;
  const overlap = common / Math.max(A.size, B.size);
  const exact = normalize(a) === normalize(b);
  return exact ? 1 : overlap;
}

function scoreCandidate(book, candidate) {
  const titleScore = similarity(book.title, candidate.title);
  const authorKnown = Boolean(book.author && normalize(book.author) !== "unknown");
  const authorScore = authorKnown ? similarity(book.author, candidate.author || "") : null;
  const titleExact = normalize(book.title) === normalize(candidate.title);
  const authorExact = authorKnown && normalize(book.author) === normalize(candidate.author || "");
  const titleTokens = tokens(book.title);
  const candidateTokens = tokens(candidate.title);
  const extraTokens = [...candidateTokens].filter(t => !titleTokens.has(t));
  const suspicious = /\b(chapter|volume|vol|part|contents|index|catalogue|catalog|review|summary|study guide)\b/i.test(candidate.title || "");
  let score = Math.round(titleScore * 75);
  if (authorKnown) score += Math.round((authorScore || 0) * 25);
  else score += 12;
  if (titleExact) score += 10;
  if (authorExact) score += 10;
  if (suspicious) score -= 25;
  if (extraTokens.length >= 4 && !titleExact) score -= 12;
  score = Math.max(0, Math.min(100, score));

  let quality = "reject";
  if (titleExact && (!authorKnown || authorExact || (authorScore || 0) >= 0.5) && !suspicious) quality = "strong";
  else if (score >= 72 && !suspicious) quality = "possible";
  else if (score >= 42 && !suspicious) quality = "weak";

  return {
    score, quality,
    title_match: titleExact ? "exact" : titleScore >= 0.5 ? "partial" : "low",
    author_match: !authorKnown ? "not_supplied" : authorExact ? "exact" : (authorScore || 0) >= 0.5 ? "partial" : "low"
  };
}

async function requestJson(source, url) {
  stats[source].requests++;
  let lastError;
  for (let attempt = 0; attempt <= CONFIG.retries; attempt++) {
    try {
      await sleep(CONFIG.sourceDelayMs[source] || 500);
      const response = await fetch(url, {
        headers: { "User-Agent": CONFIG.userAgent, "Accept": "application/json" },
        signal: AbortSignal.timeout(CONFIG.timeoutMs)
      });
      if (response.status === 429 || response.status === 503 || response.status === 502) {
        const retryAfter = Number(response.headers.get("retry-after"));
        if (attempt < CONFIG.retries) {
          await sleep(Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 15000)
            : CONFIG.retryBaseMs * (2 ** attempt) + Math.floor(Math.random() * 400));
          continue;
        }
        throw new Error(`HTTP ${response.status}`);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      stats[source].success++;
      return data;
    } catch (error) {
      lastError = error;
      if (attempt < CONFIG.retries) {
        await sleep(CONFIG.retryBaseMs * (2 ** attempt) + Math.floor(Math.random() * 300));
      }
    }
  }
  stats[source].errors++;
  throw lastError || new Error("Request failed");
}

function enc(value) { return encodeURIComponent(String(value || "")); }

async function searchInternetArchive(book) {
  const query = `title:("${book.title}") AND mediatype:texts`;
  const url = `https://archive.org/advancedsearch.php?q=${enc(query)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&rows=8&page=1&output=json`;
  const data = await requestJson("internet_archive", url);
  return (data.response?.docs || []).map(item => ({
    source: "internet_archive", title: item.title || "", author: Array.isArray(item.creator) ? item.creator.join("; ") : item.creator || "",
    identifier: item.identifier || "", url: item.identifier ? `https://archive.org/details/${item.identifier}` : "",
    edition_evidence: item.year ? `Catalog year: ${item.year}` : "Archive metadata record",
    access_evidence: "Archive metadata search result only; full-text access not verified",
    access_status: "not_independently_verified",
    rights_status: "not_verified",
    evidence_note: "Check item metadata, borrowing restrictions, file access, rights and applicable terms manually."
  }));
}

async function searchOpenLibrary(book) {
  const url = `https://openlibrary.org/search.json?title=${enc(book.title)}${book.author ? `&author=${enc(book.author)}` : ""}&limit=8`;
  const data = await requestJson("open_library", url);
  return (data.docs || []).map(item => ({
    source: "open_library", title: item.title || "", author: (item.author_name || []).join("; "),
    identifier: item.key || "", url: item.key ? `https://openlibrary.org${item.key}` : "",
    edition_evidence: item.edition_count ? `${item.edition_count} catalogued edition(s)` : "Work metadata",
    access_evidence: item.ia || item.ebook_access ? "Possible linked ebook/Internet Archive record; access needs separate verification" : "Bibliographic metadata only",
    access_status: "not_independently_verified",
    rights_status: "not_verified",
    evidence_note: "A Work or Edition record is not proof of unrestricted full-text access or redistribution permission."
  }));
}

async function searchGutenberg(book) {
  const url = `https://gutendex.com/books/?search=${enc(`${book.title} ${book.author || ""}`)}`;
  const data = await requestJson("gutenberg", url);
  return (data.results || []).slice(0, 8).map(item => ({
    source: "gutenberg", title: item.title || "", author: (item.authors || []).map(a => a.name).join("; "),
    identifier: String(item.id || ""), url: `https://www.gutenberg.org/ebooks/${item.id}`,
    edition_evidence: item.languages?.join(", ") || "Project Gutenberg catalog record",
    access_evidence: Object.keys(item.formats || {}).some(k => /text\/html|text\/plain/i.test(k))
      ? "Catalog advertises HTML/plain-text format; direct retrieval and completeness still need checking"
      : "No common HTML/plain-text format listed",
    access_status: Object.keys(item.formats || {}).some(k => /text\/html|text\/plain/i.test(k)) ? "format_listed_not_verified" : "not_independently_verified",
    rights_status: item.copyright === false ? "license_or_pd_claim_requires_territory_review" : "not_verified",
    evidence_note: "Gutendex copyright field is a source claim, not global legal clearance. Verify Project Gutenberg terms and reader territory."
  }));
}

async function searchGoogleBooks(book) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${enc(`intitle:${book.title}${book.author ? ` inauthor:${book.author}` : ""}`)}&maxResults=8`;
  const data = await requestJson("google_books", url);
  return (data.items || []).map(item => {
    const info = item.volumeInfo || {}, access = item.accessInfo || {};
    return {
      source: "google_books", title: info.title || "", author: (info.authors || []).join("; "),
      identifier: item.id || "", url: item.id ? `https://books.google.com/books?id=${item.id}` : "",
      edition_evidence: [info.publishedDate, info.publisher, info.language].filter(Boolean).join(" | ") || "Volume metadata",
      access_evidence: `viewability=${access.viewability || "unknown"}; embeddable=${Boolean(access.embeddable)}`,
      access_status: access.viewability === "ALL_PAGES" ? "full_view_claim_needs_manual_check" : access.viewability === "PARTIAL" ? "preview_only_or_limited" : "not_independently_verified",
      rights_status: "not_verified",
      evidence_note: "Google Books viewability/preview status does not grant redistribution rights."
    };
  });
}

async function searchWikisource(book) {
  const lang = book.language === "bn" ? "bn" : book.language === "en" ? "en" : book.language;
  const endpoint = `https://${lang}.wikisource.org/w/api.php`;
  const params = new URLSearchParams({
    action: "query", list: "search", srsearch: `intitle:"${book.title}"`,
    srnamespace: "0", srlimit: "8", format: "json", origin: "*"
  });
  const data = await requestJson("wikisource", `${endpoint}?${params.toString()}`);
  return (data.query?.search || []).map(item => ({
    source: "wikisource", title: item.title || "", author: "",
    identifier: item.pageid ? String(item.pageid) : "",
    url: `https://${lang}.wikisource.org/wiki/${encodeURIComponent((item.title || "").replace(/ /g, "_"))}`,
    edition_evidence: `Wikisource page ID ${item.pageid || "unknown"}`,
    access_evidence: "Wikisource search result; page content, completeness, author and license still need checking",
    access_status: "page_exists_claim_needs_content_check",
    rights_status: "license_not_verified",
    evidence_note: "A matching page may be a chapter, index, disambiguation page or partial transcription."
  }));
}

const SEARCHERS = {
  internet_archive: searchInternetArchive,
  open_library: searchOpenLibrary,
  gutenberg: searchGutenberg,
  google_books: searchGoogleBooks,
  wikisource: searchWikisource
};

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { out[index] = await fn(items[index], index); }
      catch (error) { out[index] = { error: error.message }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function parseCSVLine(line) {
  const values = [];
  let value = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"' && line[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) { values.push(value); value = ""; }
    else value += char;
  }
  values.push(value);
  return values;
}

function parseCSV(content) {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) throw new Error("books.csv is empty or has no data rows.");
  const headers = parseCSVLine(lines[0]).map(x => x.trim());
  const required = ["title", "author", "language"];
  for (const field of required) if (!headers.includes(field)) throw new Error(`books.csv missing required column: ${field}`);
  return lines.slice(1).map((line, index) => {
    const values = parseCSVLine(line);
    const row = Object.fromEntries(headers.map((h, i) => [h, (values[i] || "").trim()]));
    return {
      id: row.book_id || row.id || String(index + 1),
      title: row.title,
      author: row.author,
      language: (row.language || "en").toLowerCase(),
      category: row.category || "",
      edition_year: row.edition_year || ""
    };
  }).filter(book => book.title);
}

function csvEscape(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function makeCandidate(book, raw) {
  const match = scoreCandidate(book, raw);
  return {
    book_id: book.id, book_title: book.title, book_author: book.author,
    language: book.language, candidate_source: raw.source,
    candidate_title: raw.title, candidate_author: raw.author,
    match_quality: match.quality, title_match: match.title_match,
    author_match: match.author_match, match_score: match.score,
    edition_evidence: raw.edition_evidence || "",
    access_evidence: raw.access_evidence || "",
    access_status: raw.access_status || "not_independently_verified",
    rights_status: raw.rights_status || "not_verified",
    reader_approved: false, candidate_url: raw.url || "",
    identifier: raw.identifier || "", evidence_note: raw.evidence_note || "",
    checked_at: new Date().toISOString()
  };
}

async function main() {
  const books = parseCSV(await fs.readFile(CONFIG.input, "utf8"));
  if (!books.length) throw new Error("No valid books found in books.csv.");
  console.log(`OpenShelf Engine ${CONFIG.version}: ${books.length} catalog records`);

  const perBook = await mapLimit(books, CONFIG.bookConcurrency, async book => {
    const results = [];
    for (const source of SOURCES) {
      try {
        const rawCandidates = await SEARCHERS[source](book);
        stats[source].candidates += rawCandidates.length;
        for (const raw of rawCandidates) results.push(makeCandidate(book, raw));
      } catch (error) {
        console.warn(`[${source}] ${book.title}: ${error.message}`);
      }
    }
    return results;
  });

  const candidates = perBook.flat();
  const bookSummaries = books.map(book => {
    const rows = candidates.filter(row => row.book_id === book.id);
    const accepted = rows.filter(row => row.match_quality !== "reject");
    const best = [...accepted].sort((a, b) => b.match_score - a.match_score)[0];
    return {
      book_id: book.id, title: book.title, author: book.author, language: book.language,
      candidate_count: rows.length,
      strong_candidates: rows.filter(x => x.match_quality === "strong").length,
      possible_candidates: rows.filter(x => x.match_quality === "possible").length,
      weak_candidates: rows.filter(x => x.match_quality === "weak").length,
      rejected_candidates: rows.filter(x => x.match_quality === "reject").length,
      status: !best ? "no_usable_match" : best.match_quality === "strong" ? "strong_metadata_match" :
        best.match_quality === "possible" ? "possible_metadata_match" : "weak_metadata_match",
      best_candidate_source: best?.candidate_source || "",
      best_candidate_title: best?.candidate_title || "",
      best_candidate_url: best?.candidate_url || "",
      reader_approved: false
    };
  });

  const counts = Object.fromEntries(["strong", "possible", "weak", "reject"].map(q =>
    [q, candidates.filter(x => x.match_quality === q).length]));
  const report = [
    `# OpenShelf Discovery & Verification Report`,
    ``,
    `- Engine: ${CONFIG.version}`,
    `- Generated: ${new Date().toISOString()}`,
    `- Catalog books: ${books.length}`,
    `- Languages: ${new Set(books.map(x => x.language)).size}`,
    `- Candidate records: ${candidates.length}`,
    `- Candidate quality: strong ${counts.strong}, possible ${counts.possible}, weak ${counts.weak}, rejected ${counts.reject}`,
    `- Books with a usable (non-rejected) candidate: ${bookSummaries.filter(x => x.status !== "no_usable_match").length}`,
    `- Reader-approved books: 0`,
    ``,
    `## Source health`,
    `| Source | Requests | Success | Errors | Candidates |`,
    `|---|---:|---:|---:|---:|`,
    ...SOURCES.map(s => `| ${s} | ${stats[s].requests} | ${stats[s].success} | ${stats[s].errors} | ${stats[s].candidates} |`),
    ``,
    `## Access and rights gate`,
    `- Independently verified full-text access: 0`,
    `- Rights-approved records: 0`,
    `- Reader-approved records: 0`,
    `- All discovered records remain unapproved. Candidate matching is metadata discovery, not proof of a correct edition, complete text, free access, public-domain status, license or redistribution permission.`,
    `- Google Books preview/viewability and Open Library metadata do not grant reuse rights.`,
    `- Internet Archive files may be restricted, borrow-only or subject to item-specific terms.`,
    `- Project Gutenberg and Wikisource require applicable territory, license/terms and completeness checks.`,
    ``,
    `## Interpretation`,
    `A strong metadata match is only a discovery lead. Inspect the edition, author, language, complete text, access conditions, license, attribution requirements and territorial rules before enabling the OpenShelf Reader.`,
    `No match does not prove a book is unavailable. Search APIs have coverage, indexing, language and rate-limit limitations.`,
    ``,
    `## Next verification work`,
    `1. Review strong and possible candidates first.`,
    `2. Open source records and verify exact edition and complete text.`,
    `3. Record license/rights evidence and applicable territory.`,
    `4. Keep uncertain, preview-only and restricted records as Link only.`,
    ``
  ].join("\n");

  const payload = {
    engine: `OpenShelf Engine ${CONFIG.version}`,
    generated_at: new Date().toISOString(),
    catalog: { books: books.length, languages: [...new Set(books.map(x => x.language))].sort() },
    summary: {
      candidate_records: candidates.length,
      candidate_quality: counts,
      books_with_usable_candidate: bookSummaries.filter(x => x.status !== "no_usable_match").length,
      reader_approved: 0
    },
    source_health: stats,
    policy: {
      default_deny: true,
      reader_approved: false,
      rights_verified: false,
      access_verified: false,
      note: "No candidate is automatically approved. Metadata and source access indicators are not legal clearance."
    },
    books: bookSummaries,
    candidates
  };

  await fs.writeFile(CONFIG.outputs.json, JSON.stringify(payload, null, 2));
  const csv = [CSV_FIELDS.join(","), ...candidates.map(row => CSV_FIELDS.map(key => csvEscape(row[key])).join(","))].join("\n");
  await fs.writeFile(CONFIG.outputs.csv, csv);
  await fs.writeFile(CONFIG.outputs.report, report);
  console.log(`Completed: ${candidates.length} candidates. Reader-approved: 0.`);
  console.log("Generated results.json, results.csv and coverage-report.md");
}

main().catch(error => {
  console.error("OpenShelf Engine failed:", error);
  process.exitCode = 1;
});
