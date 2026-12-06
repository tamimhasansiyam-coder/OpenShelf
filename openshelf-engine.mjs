
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const CONFIG = {
  version: "5.1.3",
  input: "books.csv",
  timeoutMs: 30000,
  retries: 2,
  concurrency: 3,
  maxQueries: 3,
  resultsPerSource: 20,
  gapMs: {
    internet_archive: 500,
    open_library: 500,
    gutenberg: 1200,
    google_books: 1500,
    wikisource: 500
  },
  googleBooksKey: process.env.GOOGLE_BOOKS_API_KEY || "",
  googleBooksMaxRequests: process.env.GOOGLE_BOOKS_API_KEY ? 300 : 4,
  disableAfter429: {
    google_books: 1,
    default: 3
  },
  cacheDir: process.env.NO_CACHE ? "" : ".cache"
};

const SOURCES = [
  "internet_archive",
  "open_library",
  "gutenberg",
  "google_books",
  "wikisource"
];

const RUN_ORDER = [
  "internet_archive",
  "open_library",
  "gutenberg",
  "wikisource",
  "google_books"
];

const LANG_GROUPS = [
  ["bn", "ben", "bengali", "bangla"],
  ["en", "eng", "english"],
  ["hi", "hin", "hindi"],
  ["ur", "urd", "urdu"],
  ["ar", "ara", "arabic"],
  ["fr", "fre", "fra", "french"],
  ["de", "ger", "deu", "german"],
  ["es", "spa", "spanish"],
  ["pt", "por", "portuguese"],
  ["ru", "rus", "russian"],
  ["zh", "chi", "zho", "chinese"],
  ["ja", "jpn", "japanese"],
  ["it", "ita", "italian"],
  ["la", "lat", "latin"]
];

const LANG_INDEX = new Map();

LANG_GROUPS.forEach((group, i) => {
  group.forEach(k => LANG_INDEX.set(k, i));
});

const SCRIPTS = {
  bengali: /\p{Script=Bengali}/u,
  latin: /\p{Script=Latin}/u,
  arabic: /\p{Script=Arabic}/u,
  devanagari: /\p{Script=Devanagari}/u,
  cyrillic: /\p{Script=Cyrillic}/u,
  han: /\p{Script=Han}/u,
  kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/u
};

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

const unique = values =>
  [...new Set(values.filter(Boolean))];

const clean = value =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = value =>
  clean(value).split(" ").filter(Boolean);

const titleKey = value => {
  const c = clean(value);
  const stripped = c.replace(/^(the|a|an) /, "");
  return stripped || c;
};

const scriptsOf = value =>
  new Set(
    Object.entries(SCRIPTS)
      .filter(([, re]) => re.test(value))
      .map(([name]) => name)
  );

const sharesScript = (a, b) => {
  const B = scriptsOf(b);
  return [...scriptsOf(a)].some(x => B.has(x));
};

// ---------- CSV ----------

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") {
      field += c;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  const headers = (rows.shift() || []).map(x =>
    x.trim().replace(/^\uFEFF/, "")
  );

  return rows
    .filter(r => r.some(x => x.trim()))
    .map(r =>
      Object.fromEntries(
        headers.map((h, i) => [h, (r[i] ?? "").trim()])
      )
    );
}

function csvCell(value) {
  const s = String(value ?? "");

  return /[",\n\r]/.test(s)
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function toCSV(rows, columns) {
  return (
    [
      columns.join(","),
      ...rows.map(r =>
        columns.map(c => csvCell(r[c])).join(",")
      )
    ].join("\n") + "\n"
  );
}

// ---------- Matching ----------

function languageIds(value) {
  const raw = (Array.isArray(value) ? value : [value])
    .flatMap(x => String(x ?? "").split(/[;,|/\s]+/))
    .map(x => x.toLowerCase().split(/[-_]/)[0])
    .filter(Boolean);

  return {
    raw,
    known: new Set(
      raw
        .map(x => LANG_INDEX.get(x))
        .filter(x => x !== undefined)
    )
  };
}

function languageMatch(target, candidate) {
  const c = languageIds(candidate);
  const t = languageIds(target);

  if (!c.raw.length || !t.known.size || !c.known.size) {
    return "unknown";
  }

  return [...t.known].some(x => c.known.has(x))
    ? "match"
    : "mismatch";
}

const AUTHOR_STOP = new Set([
  "the",
  "of",
  "and",
  "by",
  "dr",
  "mr",
  "sir",
  "সম্পাদিত",
  "অনূদিত"
]);

const AUTHOR_PLACEHOLDER = new Set([
  "anonymous",
  "unknown",
  "various",
  "n a"
]);

function authorMatch(target, candidate, aliases = "") {
  if (!target || !candidate) return "missing";

  const names = [target, ...String(aliases || "").split("|")]
    .map(x => x.trim())
    .filter(Boolean);

  const parts = String(candidate)
    .split(/[;|]/)
    .map(x => x.trim())
    .filter(x => x && !AUTHOR_PLACEHOLDER.has(clean(x)));

  if (!parts.length) return "missing";

  let comparable = false;
  let best = 0;

  for (const part of parts) {
    const cand = tokens(part)
      .filter(x => !AUTHOR_STOP.has(x));

    if (!cand.length) continue;

    for (const name of names) {
      if (!sharesScript(name, part)) continue;

      const a = tokens(name)
        .filter(x => !AUTHOR_STOP.has(x));

      if (!a.length) continue;

      comparable = true;

      const n = a.filter(x => cand.includes(x)).length;
      const ratio = n / Math.max(a.length, cand.length);

      if (
        (n === a.length &&
          (a.length >= 2 || ratio >= 0.5)) ||
        (n >= 2 && ratio >= 0.66)
      ) {
        return "match";
      }

      best = Math.max(best, ratio);
    }
  }

  if (!comparable) return "unverifiable";

  return best === 0 ? "mismatch" : "partial";
}

function bookTitles(book) {
  return unique(
    [book.title, book.titleLatin, book.alternative_titles]
      .flatMap(x => String(x || "").split("|"))
      .map(x => x.trim())
  );
}

function candidateTitleVariants(title) {
  const full = String(title || "");

  const main = full
    .split(/\s*:\s*|\s+[-–—]\s+|\s+\/\s+/)[0]
    .trim();

  const noParen = full
    .replace(/\s*[(\[].*?[)\]]\s*/g, " ")
    .trim();

  return [
    { text: full, stripped: false },
    ...(main && main !== full
      ? [{ text: main, stripped: true }]
      : []),
    ...(noParen && noParen !== full
      ? [{ text: noParen, stripped: true }]
      : [])
  ];
}

function compareTitles(target, candidate, stripped) {
  const a = titleKey(target);
  const b = titleKey(candidate);

  if (!a || !b) {
    return {
      score: 0,
      level: "none",
      reason: "missing_title"
    };
  }

  if (a === b) {
    return stripped
      ? {
          score: 0.88,
          level: "near",
          reason: "main_title_match"
        }
      : {
          score: 1,
          level: "exact",
          reason: "exact_title"
        };
  }

  const aset = new Set(a.split(" "));
  const bset = new Set(b.split(" "));

  const inter = [...aset].filter(x => bset.has(x)).length;

  const dice =
    (2 * inter) / Math.max(aset.size + bset.size, 1);

  const containment = a.includes(b) || b.includes(a);

  const lengthRatio =
    Math.min(a.length, b.length) /
    Math.max(a.length, b.length);

  if (dice >= 0.9 && lengthRatio >= 0.82 && !containment) {
    return {
      score: 0.88,
      level: "near",
      reason: "near_exact_title"
    };
  }

  if (dice >= 0.82 && lengthRatio >= 0.72) {
    return {
      score: 0.72,
      level: "similar",
      reason: "similar_title"
    };
  }

  return {
    score: Math.min(0.55, dice * 0.65),
    level: "weak",
    reason: containment
      ? "substring_only"
      : "low_title_overlap"
  };
}

function titleEvidence(targets, candidateTitle) {
  const list = Array.isArray(targets)
    ? targets
    : [targets];

  const variants = candidateTitleVariants(candidateTitle);

  let best = {
    score: 0,
    level: "none",
    reason: "missing_title"
  };

  for (const t of list) {
    for (const v of variants) {
      const e = compareTitles(t, v.text, v.stripped);

      if (e.score > best.score) {
        best = e;
      }
    }
  }

  return best;
}

function classify(book, cand) {
  const title = titleEvidence(
    bookTitles(book),
    cand.title
  );

  const author = authorMatch(
    book.author,
    cand.author,
    book.author_aliases
  );

  const lang = languageMatch(
    book.language,
    cand.languages ?? cand.language
  );

  const reasons = [
    title.reason,
    `author_${author}`,
    `language_${lang}`
  ];

  if (lang === "mismatch") {
    return {
      quality: "reject",
      score: 0,
      reasons: [
        ...reasons,
        "known_language_mismatch"
      ]
    };
  }

  if (author === "mismatch") {
    return {
      quality: "reject",
      score: 0,
      reasons: [
        ...reasons,
        "known_author_mismatch"
      ]
    };
  }

  let score = title.score * 65;

  if (author === "match") {
    score += 30;
  } else if (author === "partial") {
    score += 12;
  } else if (author === "missing") {
    score += 0;
  } else {
    score += 4;
  }

  if (lang === "match") {
    score += 5;
  } else if (lang === "unknown") {
    score -= 4;
  }

  if (book.author && author !== "match") {
    score = Math.min(score, 79);
  }

  if (title.level === "weak" || title.level === "none") {
    score = Math.min(score, 49);
  }

  if (title.reason === "substring_only") {
    score = Math.min(score, 54);
  }

  const goodTitle = [
    "exact",
    "near",
    "similar"
  ].includes(title.level);

  const authorUncheckable =
    author === "missing" ||
    author === "unverifiable";

  let quality = "reject";

  if (
    title.level === "exact" &&
    (!book.author || author === "match")
  ) {
    quality = "strong";
  } else if (
    goodTitle &&
    (
      score >= 62 ||
      (title.level === "exact" && authorUncheckable)
    )
  ) {
    quality = "possible";
  } else if (score >= 35) {
    quality = "weak";
  }

  return {
    quality,
    score: Math.round(score),
    reasons
  };
}

// ---------- HTTP and Source Scheduling ----------

const sourceStats = Object.fromEntries(
  SOURCES.map(name => [
    name,
    {
      attempts: 0,
      success: 0,
      errors: 0,
      timeouts: 0,
      throttles: 0,
      skipped: 0,
      cache_hits: 0,
      candidates: 0
    }
  ])
);

const state = Object.fromEntries(
  SOURCES.map(name => [
    name,
    {
      next: 0,
      cooldownUntil: 0,
      throttleCount: 0,
      disabled: false
    }
  ])
);

let googleRequests = 0;

const sourceQueues = Object.fromEntries(
  SOURCES.map(name => [name, Promise.resolve()])
);

async function withSourceQueue(source, task) {
  const previous = sourceQueues[source];

  let release;

  sourceQueues[source] = new Promise(resolve => {
    release = resolve;
  });

  await previous;

  try {
    return await task();
  } finally {
    release();
  }
}

async function throttle(source) {
  const st = state[source];

  const now = Date.now();

  const slot = Math.max(
    now,
    st.next,
    st.cooldownUntil
  );

  st.next = slot + CONFIG.gapMs[source];

  if (slot > now) {
    await sleep(slot - now);
  }
}

async function fetchJSON(url, source) {
  const st = state[source];
  const stat = sourceStats[source];

  if (st.disabled) {
    stat.skipped++;
    return null;
  }

  const cacheFile = CONFIG.cacheDir
    ? `${CONFIG.cacheDir}/${crypto
        .createHash("sha1")
        .update(url)
        .digest("hex")}.json`
    : "";

  if (cacheFile) {
    try {
      const cached = JSON.parse(
        await fs.readFile(cacheFile, "utf8")
      );

      stat.cache_hits++;

      return cached;
    } catch {
      // Cache miss or invalid cache.
    }
  }

  let lastError;

  for (
    let attempt = 0;
    attempt <= CONFIG.retries;
    attempt++
  ) {
    if (st.disabled) break;

    try {
      const data = await withSourceQueue(
        source,
        async () => {
          if (st.disabled) return null;

          // Check cooldown immediately before request.
          await throttle(source);

          if (st.disabled) return null;

          stat.attempts++;

          const controller = new AbortController();

          const timer = setTimeout(
            () => controller.abort(),
            CONFIG.timeoutMs
          );

          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: {
                "User-Agent":
                  `OpenShelf/${CONFIG.version} (open-source digital library)`
              }
            });

            if (res.status === 429) {
              stat.throttles++;
              st.throttleCount++;

              const retryAfter = Number(
                res.headers.get("retry-after")
              );

              const wait = Math.min(
                Number.isFinite(retryAfter) &&
                retryAfter > 0
                  ? retryAfter * 1000
                  : 20000 * (attempt + 1),
                60000
              );

              st.cooldownUntil = Date.now() + wait;

              const limit =
                CONFIG.disableAfter429[source] ??
                CONFIG.disableAfter429.default;

              if (st.throttleCount >= limit) {
                st.disabled = true;
              }

              const error = new Error("HTTP 429");
              error.retryable = true;

              throw error;
            }

            if (!res.ok) {
              const error = new Error(
                `HTTP ${res.status}`
              );

              error.retryable = res.status >= 500;

              throw error;
            }

            const payload = await res.json();

            stat.success++;

            if (cacheFile) {
              const tempFile =
                `${cacheFile}.${process.pid}.tmp`;

              await fs.writeFile(
                tempFile,
                JSON.stringify(payload)
              );

              await fs.rename(
                tempFile,
                cacheFile
              );
            }

            return payload;
          } finally {
            clearTimeout(timer);
          }
        }
      );

      if (data === null) {
        stat.skipped++;
        break;
      }

      return data;
    } catch (error) {
      lastError = error;

      if (error?.name === "AbortError") {
        stat.timeouts++;
      }

      if (error?.retryable === false) {
        break;
      }

      if (
        attempt < CONFIG.retries &&
        !st.disabled &&
        !/429/.test(error.message)
      ) {
        await sleep(900 * (attempt + 1));
      }
    }
  }

  stat.errors++;

  throw lastError || new Error("Unknown request error");
}

// ---------- Searchers ----------

function makeQueries(book) {
  return bookTitles(book).slice(0, CONFIG.maxQueries);
}

const candidate = (source, data) => ({
  source,
  ...data
});

async function searchInternetArchive(book, q) {
  const url =
    "https://archive.org/advancedsearch.php?" +
    new URLSearchParams({
      q: `title:("${q.replace(/"/g, "")}") AND mediatype:texts`,
      fl: "identifier,title,creator,language,year,mediatype",
      rows: String(CONFIG.resultsPerSource),
      page: "1",
      output: "json"
    });

  const data = await fetchJSON(
    url,
    "internet_archive"
  );

  if (!data) return [];

  return (data.response?.docs || []).map(x =>
    candidate("internet_archive", {
      title: Array.isArray(x.title)
        ? x.title[0]
        : x.title || "",
      author: Array.isArray(x.creator)
        ? x.creator.join("; ")
        : x.creator || "",
      language: x.language || "",
      identifier: x.identifier || "",
      url: x.identifier
        ? `https://archive.org/details/${x.identifier}`
        : "",
      year: x.year || ""
    })
  );
}

async function searchOpenLibrary(book, q) {
  const url =
    "https://openlibrary.org/search.json?" +
    new URLSearchParams({
      title: q,
      limit: String(CONFIG.resultsPerSource),
      fields:
        "key,title,author_name,language,first_publish_year,edition_key"
    });

  const data = await fetchJSON(
    url,
    "open_library"
  );

  if (!data) return [];

  return (data.docs || []).map(x =>
    candidate("open_library", {
      title: x.title || "",
      author: (x.author_name || []).join("; "),
      languages: x.language || [],
      identifier: x.key || "",
      year: x.first_publish_year || "",
      url: x.key
        ? `https://openlibrary.org${x.key}`
        : ""
    })
  );
}

async function searchGutenberg(book, q) {
  const url =
    "https://gutendex.com/books/?" +
    new URLSearchParams({
      search: q
    });

  const data = await fetchJSON(
    url,
    "gutenberg"
  );

  if (!data) return [];

  return (data.results || [])
    .slice(0, CONFIG.resultsPerSource)
    .map(x =>
      candidate("gutenberg", {
        title: x.title || "",
        author: (x.authors || [])
          .map(a => a.name)
          .join("; "),
        language: x.languages || [],
        identifier: String(x.id || ""),
        url: x.id
          ? `https://www.gutenberg.org/ebooks/${x.id}`
          : ""
      })
    );
}

async function searchGoogleBooks(book, q) {
  if (
    googleRequests >= CONFIG.googleBooksMaxRequests
  ) {
    sourceStats.google_books.skipped++;
    return [];
  }

  googleRequests++;

  const params = {
    q: `intitle:${q}`,
    maxResults: "10"
  };

  const ids = languageIds(book.language);

  if (ids.known.size) {
    params.langRestrict =
      LANG_GROUPS[[...ids.known][0]][0];
  }

  if (CONFIG.googleBooksKey) {
    params.key = CONFIG.googleBooksKey;
  }

  const data = await fetchJSON(
    "https://www.googleapis.com/books/v1/volumes?" +
      new URLSearchParams(params),
    "google_books"
  );

  if (!data) return [];

  return (data.items || []).map(x =>
    candidate("google_books", {
      title: x.volumeInfo?.title || "",
      author: (
        x.volumeInfo?.authors || []
      ).join("; "),
      language: x.volumeInfo?.language || "",
      identifier: x.id || "",
      url: x.volumeInfo?.infoLink || "",
      year: x.volumeInfo?.publishedDate || ""
    })
  );
}

async function searchWikisource(book, q) {
  const ids = languageIds(book.language);

  const wiki = ids.known.size
    ? LANG_GROUPS[[...ids.known][0]][0]
    : String(book.language || "en").toLowerCase();

  const url =
    `https://${wiki}.wikisource.org/w/api.php?` +
    new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: q,
      srnamespace: "0",
      srlimit: String(CONFIG.resultsPerSource),
      format: "json",
      origin: "*"
    });

  const data = await fetchJSON(
    url,
    "wikisource"
  );

  if (!data) return [];

  return (data.query?.search || []).map(x =>
    candidate("wikisource", {
      title: x.title || "",
      author: "",
      language: wiki,
      identifier: x.title || "",
      url:
        `https://${wiki}.wikisource.org/wiki/` +
        encodeURIComponent(
          (x.title || "").replace(/ /g, "_")
        )
    })
  );
}

const SEARCHERS = {
  internet_archive: searchInternetArchive,
  open_library: searchOpenLibrary,
  gutenberg: searchGutenberg,
  google_books: searchGoogleBooks,
  wikisource: searchWikisource
};

async function runPool(items, limit, worker) {
  let next = 0;

  await Promise.all(
    Array.from(
      {
        length: Math.min(limit, items.length)
      },
      async () => {
        while (true) {
          const index = next++;

          if (index >= items.length) return;

          await worker(items[index], index);
        }
      }
    )
  );
}

// ---------- Main ----------

const COLUMNS = [
  "book_id",
  "target_title",
  "target_author",
  "target_language",
  "source",
  "candidate_title",
  "candidate_author",
  "candidate_language",
  "identifier",
  "url",
  "year",
  "quality",
  "score",
  "reasons",
  "rights_verified",
  "terms_verified",
  "full_text_verified",
  "reader_approved"
];

const QUALITY_ORDER = [
  "strong",
  "possible",
  "weak",
  "reject"
];

async function processBook(book, index, total) {
  const bookId =
    book.id ||
    `book-${String(index + 1).padStart(3, "0")}`;

  const queries = makeQueries(book);
  const found = [];

  for (const source of RUN_ORDER) {
    if (source === "google_books") {
      const satisfied = found.some(x =>
        ["strong", "possible"].includes(
          classify(book, x).quality
        )
      );

      if (satisfied) {
        sourceStats.google_books.skipped++;
        continue;
      }
    }

    for (const q of queries) {
      try {
        const results = await SEARCHERS[source](
          book,
          q
        );

        sourceStats[source].candidates +=
          results.length;

        found.push(...results);
      } catch (error) {
        console.error(
          `[${source}] ${book.title}: ${error.message}`
        );
      }

      if (source === "google_books") break;
    }
  }

  const evaluated = found
    .map(item => {
      const verdict = classify(book, item);

      return {
        book_id: bookId,
        target_title: book.title,
        target_author: book.author,
        target_language: book.language,
        source: item.source,
        candidate_title: item.title,
        candidate_author: item.author,
        candidate_language: Array.isArray(item.languages)
          ? item.languages.join(";")
          : Array.isArray(item.language)
            ? item.language.join(";")
            : item.language,
        identifier: item.identifier,
        url: item.url,
        year: item.year || "",
        quality: verdict.quality,
        score: verdict.score,
        reasons: verdict.reasons.join(";"),
        rights_verified: false,
        terms_verified: false,
        full_text_verified: false,
        reader_approved: false
      };
    })
    .sort(
      (a, b) =>
        QUALITY_ORDER.indexOf(a.quality) -
          QUALITY_ORDER.indexOf(b.quality) ||
        b.score - a.score
    );

  const rows = [
    ...new Map(
      evaluated.map(x => [
        `${x.source}|${x.identifier || x.candidate_title}`,
        x
      ])
    ).values()
  ];

  const counts = Object.fromEntries(
    QUALITY_ORDER.map(q => [
      q,
      rows.filter(x => x.quality === q).length
    ])
  );

  const best = rows[0];

  console.log(
    `[${index + 1}/${total}] ${book.title}: ${rows.length} candidates`
  );

  return {
    rows,
    summary: {
      book_id: bookId,
      title: book.title,
      author: book.author,
      language: book.language,
      candidate_count: rows.length,
      ...counts,
      best_quality:
        counts.strong
          ? "strong"
          : counts.possible
            ? "possible"
            : counts.weak
              ? "weak"
              : "none",
      best_score: best ? best.score : 0,
      best_candidate_title: best
        ? best.candidate_title
        : "",
      best_url: best ? best.url : "",
      review_required:
        counts.strong + counts.possible > 0
    }
  };
}

async function main() {
  const input = process.argv[2] || CONFIG.input;

  const books = parseCSV(
    await fs.readFile(input, "utf8")
  );

  if (!books.length) {
    throw new Error(`${input} has no book rows.`);
  }

  for (const field of [
    "title",
    "author",
    "language"
  ]) {
    if (!(field in books[0])) {
      throw new Error(
        `${input} is missing required column: ${field}`
      );
    }
  }

  const ids = books.map(b => b.id).filter(Boolean);

  const dupes = unique(
    ids.filter((x, i) => ids.indexOf(x) !== i)
  );

  if (dupes.length) {
    console.warn(
      `Duplicate book ids: ${dupes.join(", ")}`
    );
  }

  if (CONFIG.cacheDir) {
    await fs.mkdir(CONFIG.cacheDir, {
      recursive: true
    });
  }

  const processed = new Array(books.length);

  await runPool(
    books,
    CONFIG.concurrency,
    async (book, index) => {
      processed[index] = await processBook(
        book,
        index,
        books.length
      );
    }
  );

  const all = processed.flatMap(x => x.rows);
  const bookResults = processed.map(x => x.summary);

  const strong = all.filter(
    x => x.quality === "strong"
  );

  const possible = all.filter(
    x => x.quality === "possible"
  );

  const weak = all.filter(
    x => x.quality === "weak"
  );

  const needAttention = bookResults.filter(
    x => !x.review_required
  );

  const deadSources = SOURCES.filter(s => {
    const x = sourceStats[s];

    return x.success === 0 && x.cache_hits === 0;
  });

  const successfulSources = SOURCES.filter(s => {
    const x = sourceStats[s];

    return x.success > 0 || x.cache_hits > 0;
  });

  const success = successfulSources.length > 0;

  const results = {
    success,
    engine:
      "OpenShelf Discovery and Verification Engine",
    version: CONFIG.version,
    generated_at: new Date().toISOString(),

    catalog: {
      books: books.length,
      languages: unique(
        books.map(x => x.language)
      ).length
    },

    summary: {
      candidate_records: all.length,
      strong_records: strong.length,
      possible_records: possible.length,
      weak_records: weak.length,
      rejected_records: all.filter(
        x => x.quality === "reject"
      ).length,

      books_with_strong: bookResults.filter(
        x => x.strong > 0
      ).length,

      books_with_possible: bookResults.filter(
        x => x.possible > 0
      ).length,

      books_with_weak_only: bookResults.filter(
        x =>
          !x.strong &&
          !x.possible &&
          x.weak > 0
      ).length,

      books_without_candidates: bookResults.filter(
        x => x.candidate_count === 0
      ).length,

      books_needing_attention:
        needAttention.length,

      reader_approved: 0
    },

    source_health: sourceStats,

    sources_with_no_success: deadSources,
    sources_with_success: successfulSources,

    run_mode: process.env.NO_CACHE
      ? "fresh"
      : "cache-enabled",

    policy: {
      automatic_reader_approval: false,
      rights_verified: false,
      terms_verified: false,
      full_text_verified: false,
      note:
        "Discovery and metadata matching do not establish " +
        "legal reading rights or full-text availability."
    },

    books: bookResults,
    candidates: all
  };

  await fs.writeFile(
    "results.json",
    JSON.stringify(results, null, 2)
  );

  await fs.writeFile(
    "results.csv",
    toCSV(all, COLUMNS)
  );

  await fs.writeFile(
    "review-strong.csv",
    toCSV(strong, COLUMNS)
  );

  await fs.writeFile(
    "review-possible.csv",
    toCSV(possible, COLUMNS)
  );

  const report = [
    `# OpenShelf Coverage Report - v${CONFIG.version}`,
    "",
    `Generated: ${results.generated_at}`,
    `Run mode: ${results.run_mode}`,
    "",
    "## Catalog",
    `- Books: ${books.length}`,
    `- Languages: ${results.catalog.languages}`,
    "",
    "## Candidate results",
    `- Candidate records: ${all.length}`,
    `- Strong: ${strong.length}`,
    `- Possible: ${possible.length}`,
    `- Weak: ${weak.length}`,
    `- Rejected: ${results.summary.rejected_records}`,
    "",
    "## Book-level coverage",
    `- Books with Strong: ${results.summary.books_with_strong}`,
    `- Books with Possible: ${results.summary.books_with_possible}`,
    `- Books with Weak only: ${results.summary.books_with_weak_only}`,
    `- Books without candidates: ${results.summary.books_without_candidates}`,
    "",
    "## Source health",
    "| Source | Attempts | Success | Errors | Timeouts | 429 | Skipped | Cache | Candidates |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",

    ...SOURCES.map(s => {
      const x = sourceStats[s];

      return (
        `| ${s} | ${x.attempts} | ${x.success} | ` +
        `${x.errors} | ${x.timeouts} | ${x.throttles} | ` +
        `${x.skipped} | ${x.cache_hits} | ${x.candidates} |`
      );
    }),

    ...(deadSources.length
      ? [
          "",
          `Sources with no successful response: ${deadSources.join(", ")}`
        ]
      : []),

    "",
    "## Books with no Strong or Possible candidate",

    ...(needAttention.length
      ? needAttention.map(
          x =>
            `- ${x.book_id}: ${x.title} (${x.language}), best: ${x.best_quality}`
        )
      : ["- None"]),

    "",
    "## Rights and reader policy",
    "- Reader-approved: 0 (automatic approval is disabled).",
    "- Rights, source terms, and full-text access require separate verification.",
    "- Strong/Possible records are review queues, not legal or edition approval.",
    "",
    "## Review files",
    "- review-strong.csv: exact-title candidates requiring human review.",
    "- review-possible.csv: likely candidates requiring human review."
  ].join("\n");

  await fs.writeFile(
    "coverage-report.md",
    report + "\n"
  );

  console.log(
    `\nCompleted v${CONFIG.version}: ${all.length} candidates, ` +
    `${results.summary.books_with_strong} books with Strong, ` +
    `${results.summary.books_with_possible} with Possible.`
  );

  if (!success) {
    console.error(
      "Every source failed. Check network access and source health."
    );

    process.exitCode = 1;
  }
}

export {
  clean,
  parseCSV,
  titleEvidence,
  authorMatch,
  languageMatch,
  classify,
  main
};

if (
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(process.argv[1]).href
) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
