
const OPEN_LIBRARY_API = "https://openlibrary.org/search.json";

const ALLOWED_LANGUAGES = {
  bn: "ben",
  en: "eng",
  hi: "hin",
  ur: "urd"
};

const MAX_LIMIT = 20;
const DEFAULT_LIMIT = 10;
const CACHE_SECONDS = 1800;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": `public, max-age=${CACHE_SECONDS}`
    }
  });
}

function clean(value) {
  return String(value || "").trim();
}

function normalizeBook(book) {
  const workKey = clean(book.key);

  return {
    source: "open_library",
    type: "external_candidate",
    title: clean(book.title),
    authors: Array.isArray(book.author_name)
      ? book.author_name
      : [],
    first_publish_year: book.first_publish_year || null,
    edition_count: book.edition_count || 0,
    work_id: workKey,
    work_url: workKey
      ? `https://openlibrary.org${workKey}`
      : null,
    cover_url: book.cover_i
      ? `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg`
      : null,
    edition_ids: Array.isArray(book.edition_key)
      ? book.edition_key
      : [],
    languages: Array.isArray(book.language)
      ? book.language
      : [],
    isbn: Array.isArray(book.isbn)
      ? book.isbn.slice(0, 5)
      : [],
    internet_archive_ids: Array.isArray(book.ia)
      ? book.ia.slice(0, 5)
      : [],
    has_fulltext: Boolean(book.has_fulltext),
    ebook_access: book.ebook_access || null,
    public_scan: Boolean(book.public_scan_b),
    rights_verified: false,
    reader_approved: false
  };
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
  const language = clean(url.searchParams.get("lang")).toLowerCase();

  const requestedLimit = Number(url.searchParams.get("limit"));

  const limit = Number.isInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  if (!query) {
    return jsonResponse({
      success: false,
      source: "Open Library",
      error: "Missing search query",
      message: "Use ?q=book-title"
    }, 400);
  }

  if (query.length > 150) {
    return jsonResponse({
      success: false,
      error: "Search query is too long"
    }, 400);
  }

  if (language && !ALLOWED_LANGUAGES[language]) {
    return jsonResponse({
      success: false,
      error: "Unsupported language",
      supported_languages: Object.keys(ALLOWED_LANGUAGES)
    }, 400);
  }

  const searchParams = new URLSearchParams();

  searchParams.set("q", query);

  if (language) {
    searchParams.set("lang", language);
    searchParams.set(
      "language",
      ALLOWED_LANGUAGES[language]
    );
  }

  searchParams.set("limit", String(limit));

  searchParams.set(
    "fields",
    [
      "key",
      "title",
      "author_name",
      "author_key",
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
    ].join(",")
  );

  const apiUrl = `${OPEN_LIBRARY_API}?${searchParams.toString()}`;

  try {
    const response = await fetch(apiUrl, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "OpenShelf/1.0 (book discovery)"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      return jsonResponse({
        success: false,
        source: "Open Library",
        error: "External API request failed",
        upstream_status: response.status
      }, 502);
    }

    const data = await response.json();

    const rawBooks = Array.isArray(data.docs)
      ? data.docs
      : [];

    const seen = new Set();

    const results = rawBooks
      .map(normalizeBook)
      .filter(book => {
        if (!book.work_id || seen.has(book.work_id)) {
          return false;
        }

        seen.add(book.work_id);
        return true;
      });

    return jsonResponse({
      success: true,
      api: "OpenShelf Discovery API",
      version: "1.0.0",
      source: "Open Library",
      query,
      language: language || null,
      total_found: data.numFound ?? data.num_found ?? 0,
      returned: results.length,
      results
    });

  } catch (error) {
    const isTimeout = error.name === "TimeoutError";

    return jsonResponse({
      success: false,
      source: "Open Library",
      error: isTimeout
        ? "External API request timed out"
        : "Unable to connect to Open Library",
      message: error.message
    }, 504);
  }
}
