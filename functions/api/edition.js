
const OPEN_LIBRARY_BOOKS = "https://openlibrary.org/books/";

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

function getLanguageCodes(languages) {
  if (!Array.isArray(languages)) return [];

  return languages
    .map(item => {
      const key = clean(item?.key);
      return key.split("/").pop();
    })
    .filter(Boolean);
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
  const editionId = clean(url.searchParams.get("id"));

  if (!/^OL\d+M$/.test(editionId)) {
    return jsonResponse({
      success: false,
      error: "Invalid Edition ID",
      message: "Use an ID such as OL4869544M"
    }, 400);
  }

  try {
    const response = await fetch(
      `${OPEN_LIBRARY_BOOKS}${editionId}.json`,
      {
        headers: {
          "Accept": "application/json",
          "User-Agent": "OpenShelf/1.0"
        },
        signal: AbortSignal.timeout(12000)
      }
    );

    if (response.status === 404) {
      return jsonResponse({
        success: false,
        error: "Edition not found",
        edition_id: editionId
      }, 404);
    }

    if (!response.ok) {
      return jsonResponse({
        success: false,
        error: "Open Library request failed",
        upstream_status: response.status
      }, 502);
    }

    const data = await response.json();
    const languages = getLanguageCodes(data.languages);

    const workKeys = Array.isArray(data.works)
      ? data.works.map(item => item.key).filter(Boolean)
      : [];

    const archiveIds = Array.isArray(
      data.identifiers?.internet_archive
    )
      ? data.identifiers.internet_archive
      : [];

    return jsonResponse({
      success: true,
      api: "OpenShelf Edition Verification API",
      version: "1.0.0",
      source: "Open Library",
      edition_id: editionId,
      title: data.title || null,
      subtitle: data.subtitle || null,
      authors: data.authors || [],
      languages,
      bengali_language_metadata: languages.includes("ben"),
      publish_date: data.publish_date || null,
      publishers: data.publishers || [],
      number_of_pages: data.number_of_pages || null,
      physical_format: data.physical_format || null,
      isbn_10: data.isbn_10 || [],
      isbn_13: data.isbn_13 || [],
      internet_archive_ids: archiveIds,
      work_keys: workKeys,
      source_url: `${OPEN_LIBRARY_BOOKS}${editionId}`,
      metadata_verified: true,
      rights_verified: false,
      reader_approved: false
    });

  } catch (error) {
    return jsonResponse({
      success: false,
      source: "Open Library",
      error: "Edition verification request failed",
      message: error.message
    }, 502);
  }
}
