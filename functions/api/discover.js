
const OPEN_LIBRARY_API = "https://openlibrary.org/search.json";

const VERSION = "1.3.0";
const MAX_LIMIT = 20;
const DEFAULT_LIMIT = 10;
const MIN_MATCH_SCORE = 35;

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

function scoreBook(book, titleTerms, author) {
  const title = normalize(book.title);

  const authors = (book.author_name || [])
    .map(normalize);

  const expectedAuthor = normalize(author);

  let titleScore = 0;
  let titleReason = null;

  for (const term of titleTerms) {
    const expected = normalize(term);

    if (!expected || !title) continue;

    if (title === expected) {
      titleScore = Math.max(titleScore, 60);
      titleReason = "exact_title";
    } else if (
      title.includes(expected) ||
      expected.includes(title)
    ) {
      titleScore = Math.max(titleScore, 30);

      if (!titleReason) {
        titleReason = "partial_title";
      }
    }
  }

  const titleMatched = titleScore > 0;

  let authorScore = 0;
  let authorReason = null;

  const authorMatched =
    !expectedAuthor || authors.includes(expectedAuthor);

  if (authorMatched && expectedAuthor) {
    if (authors.length === 1) {
      authorScore = 35;
      authorReason = "exact_single_author";
    } else {
      authorScore = 18;
      authorReason = "co_author_match";
    }
  }

  const hasBengaliLanguage =
    (book.language || []).includes("ben");

  const languageScore = hasBengaliLanguage ? 10 : 0;

  const publicationScore =
    book.first_publish_year ? 2 : 0;

  const reasons = [];

  if (titleReason) {
    reasons.push(titleReason);
  }

  if (authorReason) {
    reasons.push(authorReason);
  }

  if (hasBengaliLanguage) {
    reasons.push("work_has_bengali_language_metadata");
  }

  if (publicationScore) {
    reasons.push("publication_data");
  }

  return {
    score:
      titleScore +
      authorScore +
      languageScore +
      publicationScore,
    reasons,
    titleMatched,
    authorMatched
  };
}

function normalizeBook(book, titleTerms, author) {
  const match = scoreBook(book, titleTerms, author);
  const key = clean(book.key);

  return {
    source: "open_library",
    type: "external_candidate",

    title: clean(book.title),
    authors: book.author_name || [],

    first_publish_year:
      book.first_publish_year || null,

    edition_count:
      book.edition_count || 0,

    work_id: key,

    work_url: key
      ? `https://openlibrary.org${key}`
      : null,

    cover_url: book.cover_i
      ? `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg`
      : null,

    edition_ids: (book.edition_key || []).slice(0, 20),

    languages: book.language || [],

    isbn: (book.isbn || []).slice(0, 5),

    internet_archive_ids:
      (book.ia || []).slice(0, 5),

    has_fulltext: Boolean(book.has_fulltext),

    ebook_access: book.ebook_access || null,

    public_scan: Boolean(book.public_scan_b),

    title_matched: match.titleMatched,

    author_matched: match.authorMatched,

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
        "User-Agent": `OpenShelf/${VERSION}`
      },
      signal: AbortSignal.timeout(12000)
    }
  );

  if (!response.ok) {
    throw new Error(
      `Open Library HTTP ${response.status}`
    );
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

  const author = clean(
    url.searchParams.get("author")
  );

  const language = clean(
    url.searchParams.get("lang")
  ).toLowerCase();

  const alternatives = url.searchParams
    .getAll("alt")
    .map(clean)
    .filter(Boolean);

  const requestedLimit = Number(
    url.searchParams.get("limit")
  );

  const limit = Number.isInteger(requestedLimit)
    ? Math.min(
        Math.max(requestedLimit, 1),
        MAX_LIMIT
      )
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
    alternatives.length > 5 ||
    alternatives.some(term => term.length > 150)
  ) {
    return jsonResponse({
      success: false,
      error: "Invalid alternative search terms"
    }, 400);
  }

  const terms = [...new Set([
    query,
    ...alternatives
  ])];

  try {
    const responses = await Promise.all(
      terms.map(term =>
        searchOpenLibrary(term, language, limit)
      )
    );

    const candidates = new Map();

    responses.forEach(data => {
      const docs = Array.isArray(data.docs)
        ? data.docs
        : [];

      for (const book of docs) {
        if (!book.key) continue;

        const candidate = normalizeBook(
          book,
          terms,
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

    const allCandidates = [...candidates.values()];

    const rejectedAuthorMismatch = allCandidates
      .filter(book => !book.author_matched)
      .length;

    const rejectedTitleMismatch = allCandidates
      .filter(book => !book.title_matched)
      .length;

    const matched = allCandidates
      .filter(book =>
        book.title_matched &&
        book.author_matched &&
        book.match_score >= MIN_MATCH_SCORE
      )
      .sort((a, b) =>
        b.match_score - a.match_score
      );

    const results = matched.slice(0, limit);

    return jsonResponse({
      success: true,

      api: "OpenShelf Discovery API",

      version: VERSION,

      source: "Open Library",

      query,

      author: author || null,

      alternative_queries: alternatives,

      language: language || null,

      search_methods: terms,

      total_found: responses.reduce(
        (sum, data) =>
          sum + (data.numFound ?? data.num_found ?? 0),
        0
      ),

      unique_candidates: candidates.size,

      matched_candidates: matched.length,

      rejected_candidates: {
        author_mismatch: rejectedAuthorMismatch,
        title_mismatch: rejectedTitleMismatch
      },

      returned: results.length,

      minimum_match_score: MIN_MATCH_SCORE,

      matching_policy: {
        title_match_required: true,
        author_match_required: Boolean(author),
        exact_author_matching: true
      },

      results

    });

  } catch (error) {
    return jsonResponse({
      success: false,

      source: "Open Library",

      api_version: VERSION,

      error: "Discovery request failed",

      message: error.message

    }, 502);
  }
}
