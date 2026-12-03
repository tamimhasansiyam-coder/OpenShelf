
/*
 * OpenShelf Coverage Checker
 * Version: 1.0.0
 * Node.js 18+
 * Search only — does not verify copyright or approve books.
 */

import fs from "node:fs/promises";

const INPUT_FILE = "books.csv";
const OUTPUT_JSON = "results.json";
const OUTPUT_CSV = "results.csv";

const SOURCES = [
  "internet_archive",
  "open_library",
  "gutenberg",
  "google_books",
  "wikisource"
];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i++;
      row.push(cell);
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some(value => value.trim() !== "")) rows.push(row);

  if (rows.length < 2) {
    throw new Error("books.csv has no book records.");
  }

  const headers = rows[0].map(value => value.trim());

  return rows.slice(1).map(values => {
    const item = {};
    headers.forEach((header, index) => {
      item[header] = (values[index] || "").trim();
    });
    return item;
  });
}

async function fetchJSON(url) {
  const response = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "OpenShelf-Coverage/1.0"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

function clean(value) {
  return String(value || "").trim();
}

function makeCandidate(source, id, title, author, url, extra = {}) {
  return {
    source,
    identifier: String(id || ""),
    title: clean(title),
    author: clean(author),
    url: url || "",
    ...extra
  };
}

async function searchInternetArchive(book) {
  const query = `title:"${book.title}" AND mediatype:texts`;

  const params = new URLSearchParams({
    q: query,
    fl: "identifier,title,creator,year,collection,licenseurl",
    rows: "5",
    output: "json"
  });

  const data = await fetchJSON(
    `https://archive.org/advancedsearch.php?${params}`
  );

  return (data.response?.docs || []).map(item =>
    makeCandidate(
      "internet_archive",
      item.identifier,
      item.title,
      item.creator,
      `https://archive.org/details/${item.identifier}`,
      {
        year: item.year || "",
        collections: item.collection || [],
        license_url: item.licenseurl || ""
      }
    )
  );
}

async function searchOpenLibrary(book) {
  const params = new URLSearchParams({
    title: book.title,
    author: book.author,
    limit: "5"
  });

  const data = await fetchJSON(
    `https://openlibrary.org/search.json?${params}`
  );

  return (data.docs || []).slice(0, 5).map(item =>
    makeCandidate(
      "open_library",
      item.key,
      item.title,
      (item.author_name || []).join("; "),
      item.key ? `https://openlibrary.org${item.key}` : "",
      {
        year: item.first_publish_year || "",
        isbn: item.isbn?.[0] || ""
      }
    )
  );
}

async function searchGutenberg(book) {
  const params = new URLSearchParams({
    search: book.title
  });

  const data = await fetchJSON(
    `https://gutendex.com/books/?${params}`
  );

  return (data.results || []).slice(0, 5).map(item =>
    makeCandidate(
      "gutenberg",
      item.id,
      item.title,
      (item.authors || []).map(author => author.name).join("; "),
      `https://www.gutenberg.org/ebooks/${item.id}`,
      {
        languages: item.languages || [],
        copyright: item.copyright
      }
    )
  );
}

async function searchGoogleBooks(book) {
  const query = `intitle:${book.title} inauthor:${book.author}`;

  const params = new URLSearchParams({
    q: query,
    maxResults: "5",
    printType: "books"
  });

  const data = await fetchJSON(
    `https://www.googleapis.com/books/v1/volumes?${params}`
  );

  return (data.items || []).slice(0, 5).map(item =>
    makeCandidate(
      "google_books",
      item.id,
      item.volumeInfo?.title,
      (item.volumeInfo?.authors || []).join("; "),
      item.volumeInfo?.infoLink || "",
      {
        published_date: item.volumeInfo?.publishedDate || "",
        viewability: item.accessInfo?.viewability || "",
        public_domain: item.accessInfo?.publicDomain === true,
        pdf_available: item.accessInfo?.pdf?.isAvailable === true
      }
    )
  );
}

async function searchWikisource(book) {
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: book.title,
    srnamespace: "0",
    srlimit: "5",
    format: "json",
    origin: "*"
  });

  const data = await fetchJSON(
    `https://bn.wikisource.org/w/api.php?${params}`
  );

  return (data.query?.search || []).map(item =>
    makeCandidate(
      "wikisource",
      item.title,
      item.title,
      "",
      `https://bn.wikisource.org/wiki/${encodeURIComponent(
        item.title.replaceAll(" ", "_")
      )}`
    )
  );
}

const SEARCHERS = {
  internet_archive: searchInternetArchive,
  open_library: searchOpenLibrary,
  gutenberg: searchGutenberg,
  google_books: searchGoogleBooks,
  wikisource: searchWikisource
};

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

async function main() {
  console.log("OpenShelf Coverage Checker 1.0.0");
  console.log("Reading books.csv...");

  const input = await fs.readFile(INPUT_FILE, "utf8");
  const books = parseCSV(input);

  console.log(`Books loaded: ${books.length}`);

  const results = [];

  for (let index = 0; index < books.length; index++) {
    const book = books[index];

    console.log(
      `Searching ${index + 1}/${books.length}: ${book.title}`
    );

    const result = {
      title: book.title,
      author: book.author,
      language: book.language,
      candidates: [],
      source_counts: {},
      errors: []
    };

    for (const source of SOURCES) {
      try {
        const candidates = await SEARCHERS[source](book);

        result.source_counts[source] = candidates.length;
        result.candidates.push(...candidates);
      } catch (error) {
        result.source_counts[source] = 0;
        result.errors.push({
          source,
          message: error.message
        });
      }

      await sleep(350);
    }

    result.total_candidates = result.candidates.length;
    result.catalog_found = result.total_candidates > 0;

    results.push(result);

    console.log(
      `Found: ${result.total_candidates} candidates`
    );
  }

  await fs.writeFile(
    OUTPUT_JSON,
    JSON.stringify(
      {
        project: "OpenShelf",
        version: "1.0.0",
        generated_at: new Date().toISOString(),
        book_count: results.length,
        rights_verified: false,
        results
      },
      null,
      2
    ),
    "utf8"
  );

  const headers = [
    "title",
    "author",
    ...SOURCES,
    "total_candidates",
    "catalog_found",
    "errors"
  ];

  const lines = [
    headers.map(csvCell).join(",")
  ];

  for (const result of results) {
    const row = [
      result.title,
      result.author,
      ...SOURCES.map(source => result.source_counts[source] || 0),
      result.total_candidates,
      result.catalog_found ? "YES" : "NO",
      result.errors.map(item =>
        `${item.source}: ${item.message}`
      ).join(" | ")
    ];

    lines.push(row.map(csvCell).join(","));
  }

  await fs.writeFile(
    OUTPUT_CSV,
    lines.join("\n"),
    "utf8"
  );

  const found = results.filter(item => item.catalog_found).length;

  console.log("");
  console.log("Coverage search completed.");
  console.log(`Total books: ${results.length}`);
  console.log(`Books found: ${found}`);
  console.log(`Books not found: ${results.length - found}`);
  console.log(`Created: ${OUTPUT_JSON}`);
  console.log(`Created: ${OUTPUT_CSV}`);
  console.log("");
  console.log("IMPORTANT: Search results do not prove copyright permission.");
}

main().catch(error => {
  console.error("Coverage test failed:", error.message);
  process.exitCode = 1;
});
                                            
