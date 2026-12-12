"use strict";

(function (root, factory) {
  const adapter = factory();

  if (typeof module !== "undefined" && module.exports) {
    module.exports = adapter;
  }

  if (root) {
    root.OpenShelfWikisourceAdapter = adapter;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const API_URL = "https://bn.wikisource.org/w/api.php";
  const SOURCE = "wikisource";
  const SOURCE_LABEL = "Bangla Wikisource";
  const TIMEOUT_MS = 18000;
  const SEARCH_LIMIT = 50;

  const resultCache = new Map();

  const PUBLIC_DOMAIN_CATEGORIES = new Set([
    "পাবলিক ডোমেইন পুরাতন",
    "পাবলিক ডোমেইন ভারত",
    "পাবলিক ডোমেইন পুরাতন-৮০-১৯২৩"
  ]);

  const FULL_WORK_SUBPAGE_EXCEPTIONS = new Set([
    "সুকুমার সমগ্র রচনাবলী (প্রথম খণ্ড)/আবোল তাবোল"
  ]);

  function normalizeText(value) {
    return String(value ?? "").normalize("NFC").trim();
  }

  function normalizeQuery(value) {
    return normalizeText(value)
      .toLocaleLowerCase()
      .replace(/\s+/g, " ");
  }

  function isBengaliQuery(value) {
    return /[\u0980-\u09FF]/u.test(String(value || ""));
  }

  function extractWikisourceYear(title) {
    const text = String(title || "").normalize("NFC");
    const bracketMatch = text.match(/[（(]([^）)]*)[）)]/u);

    if (!bracketMatch) return "";

    const yearMatch = bracketMatch[1].match(
      /(?:^|[^০-৯0-9])([০-৯0-9]{4})(?![০-৯0-9])/u
    );

    return yearMatch ? yearMatch[1] : "";
  }

  function getValidWikisourceUrl(fullurl) {
    if (typeof fullurl !== "string" || !fullurl.trim()) {
      return "";
    }

    try {
      const url = new URL(fullurl);

      if (
        url.protocol !== "https:" ||
        url.origin !== "https://bn.wikisource.org" ||
        url.username ||
        url.password
      ) {
        return "";
      }

      return url.href;
    } catch {
      return "";
    }
  }

  function getBookPrimaryAction(book) {
    if (book?.readerAvailable === false) {
      const sourceUrl = getValidWikisourceUrl(
        book.fullurl || book.sourceUrl
      );

      if (!sourceUrl) {
        return { type: "none", label: "" };
      }

      return {
        type: "source",
        label: "Open at Source",
        url: sourceUrl
      };
    }

    return {
      type: "details",
      label: "View options"
    };
  }

  async function fetchJSON(url, timeout = TIMEOUT_MS) {
    if (typeof fetch !== "function") {
      throw new Error("Fetch API is unavailable");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        method: "GET",
        mode: "cors",
        signal: controller.signal,
        headers: {
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        throw new Error("Wikisource HTTP " + response.status);
      }

      const contentType = response.headers.get("content-type") || "";

      if (!contentType.toLowerCase().includes("json")) {
        throw new Error("Wikisource returned a non-JSON response");
      }

      return await response.json();
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error("Wikisource request timed out");
      }

      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function createApiUrl(parameters) {
    const url = new URL(API_URL);

    for (const [key, value] of Object.entries(parameters)) {
      url.searchParams.set(key, String(value));
    }

    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");

    return url.href;
  }

  function getCategoryNames(categories) {
    if (!Array.isArray(categories)) return [];

    return categories
      .map((category) => {
        const title = normalizeText(category?.title);

        return title.replace(/^বিষয়শ্রেণী:/u, "");
      })
      .filter(Boolean);
  }

  function extractPeople(categories, suffix) {
    const people = [];
    const seen = new Set();

    for (const category of categories) {
      if (!category.endsWith(suffix)) continue;

      let name = category
        .slice(0, -suffix.length)
        .trim()
        .replace(/\s*[（(][^）)]*[-–—][^）)]*[）)]\s*$/u, "")
        .trim();

      name = normalizeText(name);

      if (!name || seen.has(name)) continue;

      seen.add(name);
      people.push(name);
    }

    return people;
  }

  function classifyPage(title, categories) {
    const normalizedTitle = normalizeText(title);

    const isDisambiguation = categories.some((category) =>
      category === "দ্ব্যর্থতা নিরসন পাতা" ||
      category === "উইকিউপাত্ত ভিত্তিক তালিকা"
    );

    const readerReady = categories.includes("পাঠকের জন্য প্রস্তুত");

    const publicDomainCategory = categories.some((category) =>
      PUBLIC_DOMAIN_CATEGORIES.has(category)
    );

    if (isDisambiguation) {
      return {
        pageType: "disambiguation",
        readerReady,
        publicDomainCategory
      };
    }

    if (normalizedTitle.includes("/")) {
      if (FULL_WORK_SUBPAGE_EXCEPTIONS.has(normalizedTitle)) {
        return {
          pageType: "work",
          readerReady,
          publicDomainCategory
        };
      }

      return {
        pageType: "subpage",
        readerReady,
        publicDomainCategory
      };
    }

    if (!categories.length) {
      return {
        pageType: "unverified",
        readerReady: false,
        publicDomainCategory: false
      };
    }

    if (
      readerReady &&
      publicDomainCategory
    ) {
      return {
        pageType: "edition",
        readerReady,
        publicDomainCategory
      };
    }

    return {
      pageType: "work",
      readerReady,
      publicDomainCategory
    };
  }

  function getPageScore(pageType, title) {
    switch (pageType) {
      case "edition":
        return 25;

      case "work":
        return extractWikisourceYear(title) ? 15 : 5;

      case "subpage":
        return -15;

      case "disambiguation":
        return -40;

      default:
        return -20;
    }
  }

  function normalizePage(page) {
    if (!page || typeof page !== "object") return null;
    if (!Number.isInteger(Number(page.pageid))) return null;
    if (!page.title) return null;

    const title = normalizeText(page.title);
    const categories = getCategoryNames(page.categories);
    const authors = extractPeople(categories, "রচিত");
    const translators = extractPeople(categories, "অনূদিত");
    const classification = classifyPage(title, categories);

    const fullurl = getValidWikisourceUrl(page.fullurl);
    const year = extractWikisourceYear(title);

    return {
      id: "wikisource:" + page.pageid,
      title,
      author: authors.join(", "),
      authors,
      translators,
      year,
      source: SOURCE,
      sourceLabel: SOURCE_LABEL,
      sourceUrl: fullurl,
      fullurl,
      link: fullurl,
      language: "ben",
      languages: ["ben"],
      pageId: Number(page.pageid),
      categories,
      pageType: classification.pageType,
      pageScore: getPageScore(classification.pageType, title),
      readerReady: classification.readerReady,
      publicDomainCategory: classification.publicDomainCategory,
      rightsVerified: false,
      readerAvailable: false,
      downloadAvailable: false,
      description: normalizeText(page.extract),
      isbn: [],
      archiveId: ""
    };
  }

  function getPagesArray(payload) {
    const pages = payload?.query?.pages;

    if (!pages || typeof pages !== "object") {
      return [];
    }

    return Object.values(pages);
  }

  function normalizePages(payload) {
    return getPagesArray(payload)
      .map(normalizePage)
      .filter(Boolean);
  }

  function createSearchParameters(query, phraseSearch) {
    const searchExpression = phraseSearch
      ? 'intitle:"' + normalizeText(query).replace(/["\\]/g, "") + '"'
      : normalizeText(query);

    return {
      action: "query",
      generator: "search",
      gsrsearch: searchExpression,
      gsrnamespace: 0,
      gsrlimit: SEARCH_LIMIT,
      prop: "info|categories|extracts",
      inprop: "url",
      cllimit: "max",
      exintro: 1,
      explaintext: 1,
      exchars: 180
    };
  }


  function validateMediaWikiPayload(payload) {
    if (!payload || typeof payload !== "object") {
      throw new Error("Malformed Wikisource response");
    }

    if (payload.error) {
      const code = payload.error.code || "unknown";
      const info = payload.error.info || "MediaWiki API error";

      throw new Error("Wikisource API error [" + code + "]: " + info);
    }

    return payload;
  }

  async function requestSearch(query, phraseSearch = true) {
    const parameters = createSearchParameters(query, phraseSearch);
    const url = createApiUrl(parameters);
    const payload = validateMediaWikiPayload(await fetchJSON(url));

    return normalizePages(payload);
  }

  function createCacheKey(query, language) {
    return normalizeQuery(query) + "|" + normalizeText(language || "all");
  }

  function sortResults(records) {
    return records.sort((a, b) =>
      b.pageScore - a.pageScore ||
      String(a.title).localeCompare(String(b.title), "bn")
    );
  }

  async function searchWikisource(query, options = {}) {
    const cleanQuery = normalizeText(query);
    const language = normalizeText(options.language || "");

    if (!cleanQuery) return [];

    if (language === "eng") return [];

    const cacheKey = createCacheKey(cleanQuery, language);

    if (resultCache.has(cacheKey)) {
      return resultCache.get(cacheKey).map((book) => ({ ...book }));
    }

    let records = await requestSearch(cleanQuery, true);
    let rootLookupSucceeded = true;

    const queryText = normalizeQuery(cleanQuery);
    const queryTokens = queryText.split(" ").filter(Boolean);

    const rootTitles = [
      ...new Set(
        records
          .filter((book) => book.title.includes("/"))
          .map((book) => book.title.split("/")[0].trim())
          .filter((title) => {
            const normalizedTitle = normalizeQuery(title);

            return queryTokens.every((token) =>
              normalizedTitle.includes(token)
            );
          })
      )
    ].slice(0, 20);

    if (rootTitles.length) {
      try {
        const rootPages = await fetchWikisourceRootPages(rootTitles);
        const existingIds = new Set(
          records.map((book) => book.pageId)
        );

        for (const rootPage of rootPages) {
          if (!existingIds.has(rootPage.pageId)) {
            records.push(rootPage);
            existingIds.add(rootPage.pageId);
          }
        }
      } catch (error) {
        rootLookupSucceeded = false;
        console.warn("Wikisource root lookup failed:", error);
      }
    }

    const normalizedRecords = sortResults(records);

    if (rootLookupSucceeded) {
      resultCache.set(cacheKey, normalizedRecords);
    }

    return normalizedRecords.map((book) => ({ ...book }));
  }

  async function fetchWikisourceRootPages(titles) {
    const requestedTitles = Array.isArray(titles)
      ? titles.map(normalizeText).filter(Boolean)
      : [normalizeText(titles)].filter(Boolean);

    if (!requestedTitles.length) return [];

    const uniqueTitles = [...new Set(requestedTitles)]
      .filter((title) => !title.includes("/"));

    if (!uniqueTitles.length) return [];

    const parameters = {
      action: "query",
      titles: uniqueTitles.join("|"),
      prop: "info|categories|extracts",
      inprop: "url",
      cllimit: "max",
      exintro: 1,
      explaintext: 1,
      exchars: 180
    };

    const payload = validateMediaWikiPayload(
      await fetchJSON(createApiUrl(parameters))
    );

    return normalizePages(payload);
  }

  function clearCache() {
    resultCache.clear();
  }

  function getCacheSize() {
    return resultCache.size;
  }

  return Object.freeze({
    searchWikisource,
    fetchWikisourceRootPages,
    extractWikisourceYear,
    getValidWikisourceUrl,
    getBookPrimaryAction,
    normalizePage,
    classifyPage,
    clearCache,
    getCacheSize
  });
});
