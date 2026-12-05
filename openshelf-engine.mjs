import fs from "node:fs/promises";

const CONFIG = {
  input: "books.csv",
  jsonOutput: "results.json",
  csvOutput: "results.csv",
  reportOutput: "coverage-report.md",
  version: "5.1.1",
  timeoutMs: 45000,
  retries: 2,
  bookConcurrency: 2,
  maxGoogle429PerRun: 3,
  maxGutenbergConsecutiveFailures: 8,
  maxWikisourceResults: 8,
  userAgent: "OpenShelf/5.1.1 (multilingual free-to-read discovery; contact: openshelf project)",
  backoffBaseMs: 1200,
  backoffMaxMs: 12000
};

const SOURCES = ["internet_archive", "open_library", "gutenberg", "google_books", "wikisource"];
const stats = Object.fromEntries(SOURCES.map(source => [source, {
  attempts: 0, success: 0, errors: 0, retries: 0, throttled: 0,
  timeouts: 0, candidates: 0, skipped: 0, status: "not_started"
}]));
let googleThrottleCount = 0;
let gutenbergConsecutiveFailures = 0;
let googleDisabled = false;
let gutenbergDisabled = false;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = value => String(value ?? "").replace(/^\uFEFF/, "").trim();
const normalize = value => clean(value)
  .normalize("NFKC")
  .toLocaleLowerCase()
  .replace(/[\u064B-\u065F\u0670]/g, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ")
  .trim()
  .replace(/\s+/g, " ");

function csvParse(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const headers = (rows.shift() || []).map(x => clean(x).toLowerCase());
  return rows.filter(r => r.some(v => clean(v))).map(r =>
    Object.fromEntries(headers.map((h, i) => [h, clean(r[i])]))
  );
}

function csvEscape(value) {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows, columns) {
  return [columns.join(","), ...rows.map(row => columns.map(c => csvEscape(row[c])).join(","))].join("\n");
}
function tokens(value) { return new Set(normalize(value).split(" ").filter(Boolean)); }
function overlap(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return common / Math.max(A.size, B.size);
}
function titleScore(target, candidate) {
  const a = normalize(target), b = normalize(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const token = overlap(a, b);
  const contains = a.length >= 5 && (b.includes(a) || a.includes(b)) ? 0.86 : 0;
  return Math.max(token, contains);
}
function authorScore(target, candidate) {
  if (!clean(target)) return null;
  if (!clean(candidate)) return 0;
  const a = normalize(target), b = normalize(candidate);
  if (a === b) return 1;
  return overlap(a, b);
}
function hasBadTitle(title) {
  return /\b(table of contents|contents|index|chapter|volume|vol\.|part [ivx0-9]+|appendix|bibliography|catalogue|catalog)\b/i.test(title)
    || /সূচিপত্র|অধ্যায়|অধ্যায়|খণ্ড|পরিশিষ্ট|নির্ঘণ্ট/.test(title);
}
function classify(book, item) {
  const ts = titleScore(book.title, item.title);
  const as = authorScore(book.author, item.author);
  const targetLang = clean(book.language).toLowerCase();
  const itemLang = clean(item.language).toLowerCase();
  const langMismatch = targetLang && itemLang && !languageMatches(targetLang, itemLang);
  let quality = "reject";
  let score = Math.round((ts * 0.72 + (as === null ? 0.12 : as * 0.28)) * 100);
  if (hasBadTitle(item.title) || langMismatch || ts < 0.30) quality = "reject";
  else if (ts >= 0.88 && (as === null || as >= 0.55)) quality = "strong";
  else if (ts >= 0.62 && (as === null || as >= 0.30)) quality = "possible";
  else if (ts >= 0.42) quality = "weak";
  return { quality, score, title_match: ts, author_match: as, language_mismatch: Boolean(langMismatch) };
}
function languageMatches(target, candidate) {
  const aliases = {
    bn: ["bn","ben","bengali"], en: ["en","eng","english"], hi: ["hi","hin","hindi"],
    ar: ["ar","ara","arabic"], de: ["de","ger","deu","german"], es: ["es","spa","spanish"],
    fr: ["fr","fre","fra","french"], it: ["it","ita","italian"], ja: ["ja","jpn","japanese"],
    la: ["la","lat","latin"], zh: ["zh","chi","zho","chinese"]
  };
  const group = aliases[target] || [target];
  return group.includes(candidate) || group.includes(candidate.slice(0, 2));
}
function langScriptHint(lang) {
  return ({bn:"Bengali",hi:"Hindi",ar:"Arabic",de:"German",en:"English",es:"Spanish",fr:"French",it:"Italian",ja:"Japanese",la:"Latin",zh:"Chinese"})[lang] || lang;
}
function encode(value) { return encodeURIComponent(clean(value)); }

async function requestJson(source, url, options = {}) {
  const cfg = options;
  for (let attempt = 0; attempt <= (cfg.retries ?? CONFIG.retries); attempt++) {
    stats[source].attempts++;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), cfg.timeoutMs ?? CONFIG.timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": CONFIG.userAgent, "Accept": "application/json", ...(cfg.headers || {}) }
      });
      clearTimeout(timeout);
      if (response.status === 429) {
        stats[source].throttled++;
        if (source === "google_books") {
          googleThrottleCount++;
          if (googleThrottleCount >= CONFIG.maxGoogle429PerRun) googleDisabled = true;
        }
        if (attempt < (cfg.retries ?? CONFIG.retries) && !cfg.noRetry) {
          stats[source].retries++;
          const retryAfter = Number(response.headers.get("retry-after"));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, CONFIG.backoffMaxMs)
            : Math.min(CONFIG.backoffBaseMs * (2 ** attempt), CONFIG.backoffMaxMs);
          await sleep(wait);
          continue;
        }
        throw new Error("HTTP 429 rate limited");
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      stats[source].success++;
      return data;
    } catch (error) {
      clearTimeout(timeout);
      stats[source].errors++;
      if (error?.name === "AbortError" || /aborted|timeout/i.test(error?.message || "")) stats[source].timeouts++;
      if (attempt < (cfg.retries ?? CONFIG.retries) && !cfg.noRetry && !googleDisabled) {
        stats[source].retries++;
        await sleep(Math.min(CONFIG.backoffBaseMs * (2 ** attempt), CONFIG.backoffMaxMs));
        continue;
      }
      throw error;
    }
  }
  return null;
}

function item(source, title, author, language, url, identifier, evidence = "") {
  return { source, title: clean(title), author: clean(author), language: clean(language), url: clean(url), identifier: clean(identifier), evidence };
}

async function searchInternetArchive(book) {
  const q = `title:("${book.title.replace(/"/g, '\\"')}") AND mediatype:texts`;
  const url = `https://archive.org/advancedsearch.php?q=${encode(q)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=language&rows=12&page=1&output=json`;
  const data = await requestJson("internet_archive", url);
  return (data?.response?.docs || []).map(d => item("internet_archive", d.title, Array.isArray(d.creator) ? d.creator.join("; ") : d.creator,
    Array.isArray(d.language) ? d.language[0] : d.language, `https://archive.org/details/${d.identifier}`, d.identifier,
    "Archive.org metadata result; availability and lending restrictions require separate review."));
}

async function searchOpenLibrary(book) {
  const params = new URLSearchParams({ title: book.title, limit: "12" });
  if (book.author) params.set("author", book.author);
  const data = await requestJson("open_library", `https://openlibrary.org/search.json?${params}`);
  return (data?.docs || []).map(d => item("open_library", d.title, (d.author_name || []).join("; "),
    (d.language || [])[0], d.key ? `https://openlibrary.org${d.key}` : "", d.key || "",
    "Bibliographic metadata only; a Work/Edition record does not establish readable full text or rights."));
}

async function searchGutenberg(book) {
  if (gutenbergDisabled) { stats.gutenberg.skipped++; return []; }
  try {
    const query = [book.title, book.author].filter(Boolean).join(" ");
    const data = await requestJson("gutenberg", `https://gutendex.com/books/?search=${encode(query)}`, { timeoutMs: 55000, retries: 1 });
    gutenbergConsecutiveFailures = 0;
    return (data?.results || []).slice(0, 12).map(d => {
      const formats = d.formats || {};
      const readUrl = formats["text/html; charset=utf-8"] || formats["text/html"] || formats["application/epub+zip"] || "";
      return item("gutenberg", d.title, (d.authors || []).map(a => a.name).join("; "),
        (d.languages || [])[0], readUrl || `https://www.gutenberg.org/ebooks/${d.id}`, String(d.id),
        "Gutendex catalogue result; confirm the relevant territorial copyright status and linked format.");
    });
  } catch (error) {
    gutenbergConsecutiveFailures++;
    if (gutenbergConsecutiveFailures >= CONFIG.maxGutenbergConsecutiveFailures) gutenbergDisabled = true;
    throw error;
  }
}

async function searchGoogleBooks(book) {
  if (googleDisabled) { stats.google_books.skipped++; return []; }
  const q = `intitle:${book.title}${book.author ? ` inauthor:${book.author}` : ""}`;
  const params = new URLSearchParams({ q, maxResults: "12", printType: "books" });
  if (process.env.GOOGLE_BOOKS_API_KEY) params.set("key", process.env.GOOGLE_BOOKS_API_KEY);
  const data = await requestJson("google_books", `https://www.googleapis.com/books/v1/volumes?${params}`, { retries: 1, timeoutMs: 30000 });
  return (data?.items || []).map(d => {
    const v = d.volumeInfo || {};
    return item("google_books", v.title, (v.authors || []).join("; "), (v.language || ""),
      v.infoLink || `https://books.google.com/books?id=${d.id}`, d.id,
      "Google Books metadata/preview indicator only; preview is not equivalent to full-text free reading.");
  });
}

async function searchWikisource(book) {
  const lang = clean(book.language).toLowerCase();
  const domains = { bn:"bn.wikisource.org", en:"en.wikisource.org", hi:"hi.wikisource.org", ar:"ar.wikisource.org",
    de:"de.wikisource.org", es:"es.wikisource.org", fr:"fr.wikisource.org", it:"it.wikisource.org",
    ja:"ja.wikisource.org", zh:"zh.wikisource.org" };
  const domain = domains[lang];
  if (!domain) { stats.wikisource.skipped++; return []; }
  const params = new URLSearchParams({
    action:"query", format:"json", list:"search", srsearch:`intitle:"${book.title}"`,
    srnamespace:"0", srlimit:String(CONFIG.maxWikisourceResults), origin:"*"
  });
  const data = await requestJson("wikisource", `https://${domain}/w/api.php?${params}`);
  return (data?.query?.search || []).map(d => item("wikisource", d.title, "",
    lang, `https://${domain}/wiki/${encodeURIComponent(d.title.replace(/ /g, "_"))}`, d.pageid,
    "Wikisource page search result; exact work, completeness, proofreading and license still require review."));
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
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function makeCandidate(book, raw) {
  const match = classify(book, raw);
  return {
    book_id: book.id, book_title: book.title, book_author: book.author, book_language: book.language,
    source: raw.source, candidate_title: raw.title, candidate_author: raw.author, candidate_language: raw.language,
    match_quality: match.quality, match_score: match.score,
    title_match: match.title_match.toFixed(3),
    author_match: match.author_match === null ? "" : match.author_match.toFixed(3),
    language_mismatch: match.language_mismatch,
    edition_verified: false, access_verified: false, rights_verified: false, reader_approved: false,
    candidate_url: raw.url, identifier: raw.identifier, evidence_note: raw.evidence,
    review_status: match.quality === "strong" || match.quality === "possible" ? "human_review_required" : "not_queued"
  };
}

function summarize(books, candidates) {
  const usable = new Set(candidates.filter(c => ["strong","possible","weak"].includes(c.match_quality)).map(c => c.book_id));
  const quality = { strong:0, possible:0, weak:0, reject:0 };
  for (const c of candidates) quality[c.match_quality] = (quality[c.match_quality] || 0) + 1;
  return {
    books: books.length,
    languages: [...new Set(books.map(b => b.language).filter(Boolean))].sort(),
    candidate_records: candidates.length,
    candidate_quality: quality,
    books_with_usable_candidate: usable.size,
    books_without_usable_candidate: books.length - usable.size,
    reader_approved: 0
  };
}

async function main() {
  const csv = await fs.readFile(CONFIG.input, "utf8");
  const books = csvParse(csv).map((r, i) => ({
    id: r.id || r.book_id || String(i + 1),
    title: r.title || r.book_title || "",
    author: r.author || "",
    language: (r.language || r.lang || "").toLowerCase(),
    category: r.category || ""
  })).filter(b => b.title);

  if (!books.length) throw new Error("No book rows found. Check books.csv headers: title, author, language.");
  const all = await mapLimit(books, CONFIG.bookConcurrency, async book => {
    const found = [];
    for (const source of SOURCES) {
      try {
        const results = await SEARCHERS[source](book);
        stats[source].candidates += results.length;
        found.push(...results);
      } catch (error) {
        console.error(`[${source}] ${book.title}: ${error.message}`);
      }
      const delay = source === "google_books" ? 1800 : source === "gutenberg" ? 900 : 250;
      await sleep(delay);
    }
    return found.map(raw => makeCandidate(book, raw));
  });
  const candidates = all.flat();
  for (const source of SOURCES) {
    stats[source].status = stats[source].success > 0 ? (stats[source].errors ? "partial" : "healthy")
      : stats[source].skipped > 0 ? "skipped_or_unavailable" : "unavailable";
  }
  const summary = summarize(books, candidates);
  const output = {
    engine: `OpenShelf Engine ${CONFIG.version}`,
    generated_at: new Date().toISOString(),
    catalog: { books: books.length, languages: summary.languages },
    summary,
    source_health: stats,
    policy: {
      default_deny: true, reader_approved: false, rights_verified: false, access_verified: false,
      note: "Discovery candidates are not verified editions, complete texts, legal clearance, or Reader approvals. Human review is mandatory."
    },
    books: books.map(book => {
      const rows = candidates.filter(c => c.book_id === book.id);
      return { ...book, candidate_count: rows.length, usable_candidate_count: rows.filter(c => ["strong","possible","weak"].includes(c.match_quality)).length };
    }),
    candidates
  };
  const columns = ["book_id","book_title","book_author","book_language","source","candidate_title","candidate_author","candidate_language",
    "match_quality","match_score","title_match","author_match","language_mismatch","edition_verified","access_verified",
    "rights_verified","reader_approved","candidate_url","identifier","evidence_note","review_status"];
  await fs.writeFile(CONFIG.jsonOutput, JSON.stringify(output, null, 2), "utf8");
  await fs.writeFile(CONFIG.csvOutput, toCsv(candidates, columns), "utf8");
  const report = [
    `# OpenShelf Integrated Coverage Report`,
    ``,
    `- Engine: ${CONFIG.version}`,
    `- Generated: ${output.generated_at}`,
    `- Catalog: ${summary.books} books / ${summary.languages.length} languages`,
    `- Candidate records: ${summary.candidate_records}`,
    `- Books with usable candidates: ${summary.books_with_usable_candidate}`,
    `- Books without usable candidates: ${summary.books_without_usable_candidate}`,
    `- Reader-approved: 0 (default-deny policy)`,
    ``,
    `## Candidate quality`,
    `| Quality | Records |`,
    `|---|---:|`,
    ...Object.entries(summary.candidate_quality).map(([k,v]) => `| ${k} | ${v} |`),
    ``,
    `## Source health`,
    `| Source | Attempts | Success | Errors | Retries | 429 | Timeouts | Candidates | Skipped | Status |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|---|`,
    ...SOURCES.map(s => { const x = stats[s]; return `| ${s} | ${x.attempts} | ${x.success} | ${x.errors} | ${x.retries} | ${x.throttled} | ${x.timeouts} | ${x.candidates} | ${x.skipped} | ${x.status} |`; }),
    ``,
    `## Important interpretation`,
    `- Strong/possible/weak are metadata matching grades only.`,
    `- A candidate does not prove the exact edition, complete readable text, territorial public-domain status, license, or source-term compliance.`,
    `- Internet Archive lending/restricted items must not be treated as freely readable.`,
    `- Google Books previews are not full-text access.`,
    `- Open Library Work/Edition metadata is not proof of full text.`,
    `- Every candidate remains Reader-unapproved until independent human rights and access review.`,
    ``
  ].join("\n");
  await fs.writeFile(CONFIG.reportOutput, report, "utf8");
  console.log(JSON.stringify({ summary, source_health: stats }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
