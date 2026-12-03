
import fs from "node:fs/promises";

const CONFIG = {
  input: "books.csv",
  jsonOutput: "results.json",
  csvOutput: "results.csv",
  version: "3.0.0",
  timeout: 30000,
  retries: 2,
  requestDelay: 1200
};

const SOURCES = [
  "internet_archive",
  "open_library",
  "gutenberg",
  "google_books",
  "wikisource"
];

const REQUIRED_COLUMNS = [
  "title", "author", "language", "category",
  "edition_year", "source", "identifier",
  "source_url", "edition_ok", "rights_ok",
  "terms_ok", "browser_ok", "pdfjs_ok", "notes"
];

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

// ==========================================
// CSV PARSER
// ==========================================

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  text = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i++;
      row.push(cell.trim());

      if (row.some((value) => value !== "")) {
        rows.push(row);
      }

      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell.trim());

  if (row.some((value) => value !== "")) {
    rows.push(row);
  }

  if (rows.length < 2) {
    throw new Error("books.csv has no book records.");
  }

  const headers = rows[0].map((value) =>
    value.trim().toLowerCase()
  );

  const missing = REQUIRED_COLUMNS.filter(
    (column) => !headers.includes(column)
  );

  if (missing.length) {
    throw new Error(
      `Missing CSV columns: ${missing.join(", ")}`
    );
  }

  return rows.slice(1).map((values) => {
    const item = {};

    headers.forEach((header, index) => {
      item[header] = values[index] || "";
    });

    return item;
  }).filter((book) => book.title);
}

// ==========================================
// TEXT NORMALIZATION
// ==========================================

function normalize(value = "") {
  return String(value)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[।,;:!?()[\]{}"'“”‘’\-–—_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function authorText(value) {
  if (Array.isArray(value)) {
    return value.join(", ");
  }

  return String(value || "");
}

// ==========================================
// HTTP CLIENT WITH RETRIES
// ==========================================

async function fetchJSON(url) {
  let lastError;

  for (let attempt = 0; attempt <= CONFIG.retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "OpenShelf-Coverage/3.0"
        },
        signal: AbortSignal.timeout(CONFIG.timeout)
      });

      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);

        if (
          response.status === 429 ||
          response.status === 503 ||
          response.status >= 500
        ) {
          error.retryable = true;
          error.retryAfter =
            Number(response.headers.get("retry-after")) || 0;
        }

        throw error;
      }

      return await response.json();
    } catch (error) {
      lastError = error;

      const retryable =
        error.retryable ||
        error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        error.name === "TypeError";

      if (!retryable || attempt === CONFIG.retries) {
        break;
      }

      const wait = error.retryAfter > 0
        ? error.retryAfter * 1000
        : 2000 * (attempt + 1);

      await sleep(wait);
    }
  }

  throw lastError;
}

// ==========================================
// CANDIDATE CREATOR
// ==========================================

function makeCandidate(
  source,
  title,
  author,
  identifier,
  url,
  extra = {}
) {
  return {
    source,
    title: String(title || ""),
    author: authorText(author),
    identifier: String(identifier || ""),
    url: String(url || ""),
    ...extra
  };
}

// ==========================================
// INTERNET ARCHIVE
// ==========================================

async function searchInternetArchive(book) {
  const params = new URLSearchParams({
    q: `title:"${book.title.replace(/"/g, "")}" AND mediatype:texts`,
    fl: "identifier,title,creator,year,collection,licenseurl",
    rows: "8",
    output: "json"
  });

  const data = await fetchJSON(
    `https://archive.org/advancedsearch.php?${params}`
  );

  return (data.response?.docs || []).map((item) => {
    const id = item.identifier || "";

    return makeCandidate(
      "internet_archive",
      item.title,
      item.creator,
      id,
      id ? `https://archive.org/details/${encodeURIComponent(id)}` : "",
      {
        year: item.year || "",
        collection: item.collection || [],
        license_url: item.licenseurl || ""
      }
    );
  });
}

// ==========================================
// OPEN LIBRARY
// ==========================================

async function searchOpenLibrary(book) {
  const params = new URLSearchParams({
    title: book.title,
    limit: "8"
  });

  if (book.author) {
    params.set("author", book.author);
  }

  const data = await fetchJSON(
    `https://openlibrary.org/search.json?${params}`
  );

  return (data.docs || []).map((item) => {
    const id = item.key || "";

    return makeCandidate(
      "open_library",
      item.title,
      item.author_name || [],
      id,
      id ? `https://openlibrary.org${id}` : "",
      {
        first_publish_year: item.first_publish_year || null,
        edition_count: item.edition_count || 0,
        isbn: item.isbn?.[0] || ""
      }
    );
  });
}

// ==========================================
// PROJECT GUTENBERG
// ==========================================

async function searchGutenberg(book) {
  const params = new URLSearchParams({
    search: [book.title, book.author].filter(Boolean).join(" ")
  });

  const data = await fetchJSON(
    `https://gutendex.com/books/?${params}`
  );

  return (data.results || []).map((item) => {
    const authors = (item.authors || [])
      .map((author) => author.name)
      .join(", ");

    const formats = item.formats || {};

    return makeCandidate(
      "gutenberg",
      item.title,
      authors,
      item.id,
      `https://www.gutenberg.org/ebooks/${item.id}`,
      {
        gutenberg_id: item.id,
        copyright: item.copyright,
        languages: item.languages || [],
        download_url:
          formats["application/pdf"] ||
          formats["text/html"] ||
          formats["text/plain; charset=utf-8"] ||
          ""
      }
    );
  });
}

// ==========================================
// GOOGLE BOOKS
// ==========================================

async function searchGoogleBooks(book) {
  const query = [
    `intitle:${book.title}`,
    book.author ? `inauthor:${book.author}` : ""
  ].filter(Boolean).join(" ");

  const params = new URLSearchParams({
    q: query,
    maxResults: "8",
    printType: "books"
  });

  const data = await fetchJSON(
    `https://www.googleapis.com/books/v1/volumes?${params}`
  );

  return (data.items || []).map((item) => {
    const info = item.volumeInfo || {};
    const access = item.accessInfo || {};

    return makeCandidate(
      "google_books",
      info.title,
      info.authors || [],
      item.id,
      info.infoLink || "",
      {
        published_date: info.publishedDate || "",
        page_count: info.pageCount || null,
        viewability: access.viewability || "",
        pdf_available: Boolean(access.pdf?.isAvailable)
      }
    );
  });
}

// ==========================================
// BANGLA WIKISOURCE
// ==========================================

async function searchWikisource(book) {
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: `intitle:"${book.title}"`,
    srnamespace: "0",
    srwhat: "title",
    srlimit: "8",
    format: "json",
    origin: "*"
  });

  const data = await fetchJSON(
    `https://bn.wikisource.org/w/api.php?${params}`
  );

  return (data.query?.search || []).map((item) => {
    const pageTitle = item.title || "";

    return makeCandidate(
      "wikisource",
      pageTitle,
      "",
      pageTitle,
      `https://bn.wikisource.org/wiki/${encodeURIComponent(
        pageTitle.replace(/ /g, "_")
      )}`,
      {
        namespace: item.ns,
        snippet: item.snippet || "",
        page_size: item.size || null
      }
    );
  });
}

// ==========================================
// MATCH SCORING
// ==========================================

function scoreCandidate(book, candidate) {
  const wantedTitle = normalize(book.title);
  const foundTitle = normalize(candidate.title);

  const wantedAuthor = normalize(book.author);
  const foundAuthor = normalize(candidate.author);

  let score = 0;
  let titleMatch = "none";
  let authorMatch = "unknown";

  if (wantedTitle && foundTitle === wantedTitle) {
    score += 70;
    titleMatch = "exact";
  } else if (
    wantedTitle &&
    foundTitle &&
    (
      foundTitle.includes(wantedTitle) ||
      wantedTitle.includes(foundTitle)
    )
  ) {
    score += 40;
    titleMatch = "partial";
  }

  if (wantedAuthor && foundAuthor) {
    if (
      foundAuthor.includes(wantedAuthor) ||
      wantedAuthor.includes(foundAuthor)
    ) {
      score += 20;
      authorMatch = "match";
    } else {
      authorMatch = "different";
    }
  }

  let quality = "weak";

  if (score >= 70) quality = "strong";
  else if (score >= 40) quality = "possible";

  return {
    ...candidate,
    score,
    title_match: titleMatch,
    author_match: authorMatch,
    candidate_quality: quality
  };
}

// ==========================================
// SOURCE EXECUTION
// ==========================================

const SEARCHERS = {
  internet_archive: searchInternetArchive,
  open_library: searchOpenLibrary,
  gutenberg: searchGutenberg,
  google_books: searchGoogleBooks,
  wikisource: searchWikisource
};

async function runSource(source, book) {
  try {
    const candidates = await SEARCHERS[source](book);

    return {
      source,
      status: "success",
      candidate_count: candidates.length,
      candidates
    };
  } catch (error) {
    return {
      source,
      status: "error",
      candidate_count: 0,
      candidates: [],
      error: error.message || String(error)
    };
  }
}

// ==========================================
// MAIN COVERAGE TEST
// ==========================================

async function main() {
  console.log("OpenShelf Coverage Engine");
  console.log(`Version: ${CONFIG.version}`);

  const csvText = await fs.readFile(CONFIG.input, "utf8");
  const books = parseCSV(csvText);

  console.log(`Books loaded: ${books.length}`);

  const results = [];

  for (let index = 0; index < books.length; index++) {
    const book = books[index];

    console.log(
      `\n[${index + 1}/${books.length}] ${book.title}`
    );

    const sourceResults = [];

    for (const source of SOURCES) {
      const result = await runSource(source, book);
      sourceResults.push(result);

      console.log(
        `  ${source}: ${result.status} (${result.candidate_count})` +
        (result.error ? ` - ${result.error}` : "")
      );

      await sleep(CONFIG.requestDelay);
    }

    const candidates = sourceResults
      .flatMap((item) => item.candidates)
      .map((candidate) => scoreCandidate(book, candidate))
      .sort((a, b) => b.score - a.score);

    const strongCount = candidates.filter(
      (item) => item.candidate_quality === "strong"
    ).length;

    const possibleCount = candidates.filter(
      (item) => item.candidate_quality === "possible"
    ).length;

    let coverageStatus = "no_candidate";

    if (strongCount > 0) {
      coverageStatus = "strong_title_match";
    } else if (possibleCount > 0) {
      coverageStatus = "possible_match";
    } else if (candidates.length > 0) {
      coverageStatus = "weak_only";
    }

    results.push({
      ...book,
      coverage_status: coverageStatus,
      candidate_count: candidates.length,
      strong_match_count: strongCount,
      possible_match_count: possibleCount,
      source_results: sourceResults,
      candidates
    });
  }

  // ========================================
  // SUMMARY
  // ========================================

  const summary = {
    total_books: results.length,
    books_with_candidates: results.filter(
      (item) => item.candidate_count > 0
    ).length,
    no_candidate: results.filter(
      (item) => item.coverage_status === "no_candidate"
    ).length,
    weak_only: results.filter(
      (item) => item.coverage_status === "weak_only"
    ).length,
    possible_match: results.filter(
      (item) => item.coverage_status === "possible_match"
    ).length,
    strong_title_match: results.filter(
      (item) => item.coverage_status === "strong_title_match"
    ).length,
    total_candidates: results.reduce(
      (sum, item) => sum + item.candidate_count,
      0
    ),
    source_totals: {},
    source_errors: {}
  };

  for (const source of SOURCES) {
    summary.source_totals[source] = results.reduce(
      (sum, book) =>
        sum +
        (book.source_results.find(
          (item) => item.source === source
        )?.candidate_count || 0),
      0
    );

    summary.source_errors[source] = results.reduce(
      (sum, book) => {
        const result = book.source_results.find(
          (item) => item.source === source
        );

        return sum + (result?.status === "error" ? 1 : 0);
      },
      0
    );
  }

  const output = {
    project: "OpenShelf",
    version: CONFIG.version,
    generated_at: new Date().toISOString(),
    rights_verified: false,
    pdf_verified: false,
    summary,
    results
  };

  await fs.writeFile(
    CONFIG.jsonOutput,
    JSON.stringify(output, null, 2),
    "utf8"
  );

  // ========================================
  // CSV REPORT
  // ========================================

  const csvRows = [
    [
      ...REQUIRED_COLUMNS,
      "coverage_status",
      "candidate_count",
      "strong_match_count",
      "possible_match_count",
      "best_match_source",
      "best_match_title",
      "best_match_author",
      "best_match_score",
      "best_match_url",
      ...SOURCES.map((source) => `${source}_count`),
      ...SOURCES.map((source) => `${source}_error`)
    ]
  ];

  for (const book of results) {
    const best = book.candidates[0] || {};

    const row = [
      ...REQUIRED_COLUMNS.map((column) => book[column] || ""),
      book.coverage_status,
      book.candidate_count,
      book.strong_match_count,
      book.possible_match_count,
      best.source || "",
      best.title || "",
      best.author || "",
      best.score ?? "",
      best.url || ""
    ];

    for (const source of SOURCES) {
      const item = book.source_results.find(
        (result) => result.source === source
      );

      row.push(item?.candidate_count || 0);
    }

    for (const source of SOURCES) {
      const item = book.source_results.find(
        (result) => result.source === source
      );

      row.push(item?.error || "");
    }

    csvRows.push(row);
  }

  const escapeCSV = (value) => {
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  };

  const csvOutput = csvRows
    .map((row) => row.map(escapeCSV).join(","))
    .join("\n");

  await fs.writeFile(
    CONFIG.csvOutput,
    "\uFEFF" + csvOutput,
    "utf8"
  );

  console.log("\n========== COVERAGE SUMMARY ==========");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\nFiles generated:");
  console.log(`- ${CONFIG.jsonOutput}`);
  console.log(`- ${CONFIG.csvOutput}`);
  console.log("\nRights verified: NO");
  console.log("PDF verified: NO");
  console.log("Coverage test completed.");
}

main().catch((error) => {
  console.error("Coverage test failed:", error);
  process.exitCode = 1;
});
ndidate_count: candidates.length,
      candidates
    };
  } catch (error) {
    return {
      source,
      status: "error",
      candidate_count: 0,
      candidates: [],
      error: error.message || String(error)
    };
  }
}

// ------------------------------------------
// MAIN
// ------------------------------------------

async function main() {
  console.log("OpenShelf Coverage Engine");
  console.log(`Version: ${CONFIG.version}`);

  const csvText = await fs.readFile(
    CONFIG.input,
    "utf8"
  );

  const books = parseCSV(csvText);

  if (!books.length) {
    throw new Error("No valid books found in books.csv");
  }

  console.log(`Books loaded: ${books.length}`);

  const results = [];

  for (let index = 0; index < books.length; index++) {
    const book = books[index];

    console.log(
      `\n[${index + 1}/${books.length}] ${book.title}`
    );

    const sourceResults = [];

    for (const source of SOURCES) {
      const result = await runSource(source, book);

      sourceResults.push(result);

      console.log(
        `  ${source}: ${result.status} (${result.candidate_count})` +
        (result.error ? ` - ${result.error}` : "")
      );

      await sleep(CONFIG.requestDelay);
    }

    const candidates = sourceResults
      .flatMap((item) => item.candidates)
      .map((candidate) => scoreCandidate(book, candidate))
      .sort((a, b) => b.score - a.score);

    const strongCount = candidates.filter(
      (item) => item.candidate_quality === "strong"
    ).length;

    const possibleCount = candidates.filter(
      (item) => item.candidate_quality === "possible"
    ).length;

    let coverageStatus = "no_candidate";

    if (strongCount > 0) {
      coverageStatus = "strong_title_match";
    } else if (possibleCount > 0) {
      coverageStatus = "possible_match";
    } else if (candidates.length > 0) {
      coverageStatus = "weak_only";
    }

    results.push({
      title: book.title,
      author: book.author,
      coverage_status: coverageStatus,
      candidate_count: candidates.length,
      strong_match_count: strongCount,
      possible_match_count: possibleCount,
      source_results: sourceResults,
      candidates
    });
  }

  // ----------------------------------------
  // SUMMARY
  // ----------------------------------------

  const summary = {
    total_books: results.length,
    books_with_candidates: results.filter(
      (item) => item.candidate_count > 0
    ).length,
    no_candidate: results.filter(
      (item) => item.coverage_status === "no_candidate"
    ).length,
    weak_only: results.filter(
      (item) => item.coverage_status === "weak_only"
    ).length,
    possible_match: results.filter(
      (item) => item.coverage_status === "possible_match"
    ).length,
    strong_title_match: results.filter(
      (item) => item.coverage_status === "strong_title_match"
    ).length,
    total_candidates: results.reduce(
      (sum, item) => sum + item.candidate_count,
      0
    ),
    source_totals: {},
    source_errors: {}
  };

  for (const source of SOURCES) {
    summary.source_totals[source] = results.reduce(
      (sum, book) =>
        sum +
        (book.source_results.find(
          (item) => item.source === source
        )?.candidate_count || 0),
      0
    );

    summary.source_errors[source] = results.reduce(
      (sum, book) => {
        const result = book.source_results.find(
          (item) => item.source === source
        );

        return sum + (result?.status === "error" ? 1 : 0);
      },
      0
    );
  }

  const output = {
    project: "OpenShelf",
    version: CONFIG.version,
    generated_at: new Date().toISOString(),
    rights_verified: false,
    pdf_verified: false,
    summary,
    results
  };

  await fs.writeFile(
    CONFIG.jsonOutput,
    JSON.stringify(output, null, 2),
    "utf8"
  );

  // ----------------------------------------
  // CSV REPORT
  // ----------------------------------------

  const csvRows = [
    [
      "title",
      "author",
      "coverage_status",
      "candidate_count",
      "strong_match_count",
      "possible_match_count",
      "best_match_source",
      "best_match_title",
      "best_match_author",
      "best_match_score",
      "best_match_url",
      ...SOURCES.map((source) => `${source}_count`),
      ...SOURCES.map((source) => `${source}_error`)
    ]
  ];

  for (const book of results) {
    const best = book.candidates[0] || {};

    const row = [
      book.title,
      book.author,
      book.coverage_status,
      book.candidate_count,
      book.strong_match_count,
      book.possible_match_count,
      best.source || "",
      best.title || "",
      best.author || "",
      best.score ?? "",
      best.url || ""
    ];

    for (const source of SOURCES) {
      const item = book.source_results.find(
        (result) => result.source === source
      );

      row.push(item?.candidate_count || 0);
    }

    for (const source of SOURCES) {
      const item = book.source_results.find(
        (result) => result.source === source
      );

      row.push(item?.error || "");
    }

    csvRows.push(row);
  }

  const escapeCSV = (value) => {
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  };

  const csvOutput = csvRows
    .map((row) => row.map(escapeCSV).join(","))
    .join("\n");

  await fs.writeFile(
    CONFIG.csvOutput,
    "\uFEFF" + csvOutput,
    "utf8"
  );

  console.log("\n========== COVERAGE SUMMARY ==========");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\nFiles generated:");
  console.log(`- ${CONFIG.jsonOutput}`);
  console.log(`- ${CONFIG.csvOutput}`);
  console.log("\nRights verified: NO");
  console.log("PDF verified: NO");
  console.log("Coverage test completed.");
}

main().catch((error) => {
  console.error("Coverage test failed:", error);
  process.exitCode = 1;
});
