
const OPEN_LIBRARY_API = "https://openlibrary.org/search.json";

const MAX_LIMIT = 20;
const DEFAULT_LIMIT = 10;

const FIELDS = [
  "key",
  "title",
  "author_name",
  "first_publish_year",
  "edition_count",
  "cover_i",
  "edition_key",
  "language",
  "isbn",
  "ia",
  "has_fulltext",
  "ebook_access",
  "public_scan_b"
].join(",");

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "public, max-age=1800"
    }
  });
}

function clean(value) {
  return String(value || "").trim();
}

function normalize(value) {
  return clean(value)
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function scoreBook(book, query, author) {
  const title = normalize(book.title);
  const expectedTitle = normalize(query);

  const authors = (book.author_name || [])
    .map(normalize);

  const expectedAuthor = normalize(author);

  let score = 0;
  const reasons = [];

  if (title === expectedTitle) {
    score += 60;
    reasons.push("exact_title");
  } else if (
    expectedTitle &&
    (title.includes(expectedTitle) ||
     expectedTitle.includes(title))
  ) {
    score += 35;
    reasons.push("partial_title");
  }

  if (
    expectedAuthor &&
    authors.some(name =>
      name === expectedAuthor ||
      name.includes(expectedAuthor) ||
      expectedAuthor.includes(name)
    )
  ) {
    score += 30;
    reasons.push("author_match");
  }

  if ((book.language || []).includes("ben")) {
    score += 10;
    reasons.push("bengali_edition");
  }

  if (book.first_publish_year) {
    score += 5;
    reasons.push("publication_data");
  }

  return {
    score,
    reasons
  };
}

function normalizeBook(book, query, author) {
  const match = scoreBook(book, query, author);
  const key = clean(book.key);

  return {
    source: "open_library",
    type: "external_candidate",
    title: clean(book.title),
    authors: book.author_name || [],
    first_publish_year: book.first_publish_year || null,
    edition_count: book.edition_count || 0,
    work_id: key,
    work_url: key
      ? `https://openlibrary.org${key}`
      : null,
    cover_url: book.cover_i
      ? `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg`
      : null,
    edition_ids: book.edition_key || [],
    languages: book.language || [],
    isbn: (book.isbn || []).slice(0, 5),
    internet_archive_ids: (book.ia || []).slice(0, 5),
    has_fulltext: Boolean(book.has_fulltext),
    ebook_access: book.ebook_access || null,
    public_scan: Boolean(book.public_scan),
    match_score: match.score,
    match_reasons: match.reasons,
    rights_verified: false,
    reader_approved: false
  };
}

async function searchOpenLibrary(term, language, limit) {
  const params = new URLSearchParams();

  params.set("q", term);
  params.set("limit", String(limit));
  params.set("fields", FIELDS);

  if (language) {
    params.set("lang", language);
  }

  const response = await fetch(
    `${OPEN_LIBRARY_API}?${params.toString()}`,
    {
      headers: {
        "Accept": "application/json",
        "User-Agent": "OpenShelf/1.1"
      },
      signal: AbortSignal.timeout(12000)
    }
  );

  if (!response.ok) {
    throw new Error(`Open Library HTTP ${response.status}`);
  }

  return response.json();
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400"
    }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);

  const query = clean(url.searchParams.get("q"));
  const author = clean(url.searchParams.get("author"));
  const language = clean(url.searchParams.get("lang")).toLowerCase();

  const alternatives = url.searchParams
    .getAll("alt")
    .map(clean)
    .filter(Boolean);

  const requestedLimit = Number(url.searchParams.get("limit"));

  const limit = Number.isInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  if (!query) {
    return jsonResponse({
      success: false,
      error: "Missing search query",
      message: "Use ?q=book-title"
    }, 400);
  }

  if (query.length > 150 || author.length > 150) {
    return jsonResponse({
      success: false,
      error: "Search text is too long"
    }, 400);
  }

  if (
    alternatives.some(term => term.length > 150) ||
    alternatives.length > 5
  ) {
    return jsonResponse({
      success: false,
      error: "Invalid alternative search terms"
    }, 400);
  }

  const terms = [...new Set([query, ...alternatives])];

  try {
    const responses = await Promise.all(
      terms.map(term =>
        searchOpenLibrary(term, language, limit)
      )
    );

    const candidates = new Map();

    responses.forEach((data, index) => {
      const term = terms[index];
      const docs = Array.isArray(data.docs) ? data.docs : [];

      for (const book of docs) {
        if (!book.key) continue;

        const candidate = normalizeBook(
          book,
          term,
          author
        );

        const existing = candidates.get(book.key);

        if (
          !existing ||
          candidate.match_score > existing.match_score
        ) {
          candidates.set(book.key, candidate);
        }
      }
    });

    const results = [...candidates.values()]
      .sort((a, b) => b.match_score - a.match_score)
      .slice(0, limit);

    return jsonResponse({
      success: true,
      api: "OpenShelf Discovery API",
      version: "1.1.0",
      source: "Open Library",
      query,
      author: author || null,
      alternative_queries: alternatives,
      language: language || null,
      total_found: responses.reduce(
        (sum, data) =>
          sum + (data.numFound ?? data.num_found ?? 0),
        0
      ),
      unique_candidates: candidates.size,
      returned: results.length,
      results
    });

  } catch (error) {
    return jsonResponse({
      success: false,
      source: "Open Library",
      error: "Discovery request failed",
      message: error.message
    }, 502);
  }
      }
