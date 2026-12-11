
"use strict";

// ==========================================
// OPENSHELF - MAIN APPLICATION
// ==========================================

const $ = (selector) => document.querySelector(selector);

const results = $("#results");
const statusEl = $("#status");
const searchForm = $("#searchForm");
const queryInput = $("#query");
const dialog = $("#details");
const detailBody = $("#detailBody");

const PDF_PROXY =
  "https://openshelf-pdf-proxydfa.tamimhasansiyam.workers.dev/";

let currentBooks = [];
let searchSequence = 0;
let deferredPrompt = null;

// ==========================================
// HELPERS
// ==========================================

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function normalize(source, items) {
  return items.map((item) => ({
    ...item,
    source,
    languages: normalizeLanguages(item.languages)
  }));
}

function normalizeLanguages(value) {
  const values = Array.isArray(value) ? value : [value];
  const languages = new Set();

  for (const entry of values) {
    const language = String(entry || "").trim().toLowerCase();

    if (
      language === "eng" ||
      language === "en" ||
      language.startsWith("en-") ||
      language.includes("english")
    ) {
      languages.add("eng");
    } else if (
      language === "ben" ||
      language === "bn" ||
      language.startsWith("bn-") ||
      language.includes("bengali") ||
      language.includes("bangla")
    ) {
      languages.add("ben");
    }
  }

  return [...languages];
}

function getBookDuplicateKeys(book) {
  const keys = new Set();
  const isbnValues = Array.isArray(book.isbn)
    ? book.isbn
    : [book.isbn];

  for (const value of isbnValues) {
    const isbn = String(value || "").replace(/[^0-9X]/gi, "").toUpperCase();
    if (isbn) keys.add("isbn:" + isbn);
  }

  const archiveId = String(book.archiveId || "").trim().toLowerCase();
  if (archiveId) keys.add("ia:" + archiveId);

  return [...keys];
}

async function fetchJSON(url, timeout = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function updateStatus(message) {
  if (statusEl) {
    statusEl.textContent = message;
  }
}

// ==========================================
// PWA INSTALL
// ==========================================

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;

  const button = $("#installBtn");
  if (button) button.hidden = false;
});

const installButton = $("#installBtn");

if (installButton) {
  installButton.addEventListener("click", async () => {
    if (!deferredPrompt) return;

    await deferredPrompt.prompt();
    deferredPrompt = null;
    installButton.hidden = true;
  });
}

// ==========================================
// INTERNET ARCHIVE SEARCH
// ==========================================

async function searchArchive(query) {
  const searchQuery =
    "(" + query + ") AND mediatype:(texts)";

  const url =
    "https://archive.org/advancedsearch.php?q=" +
    encodeURIComponent(searchQuery) +
    "&fl[]=identifier,title,creator,year,description,language,isbn" +
    "&rows=25&page=1&output=json";

  const data = await fetchJSON(url);
  const books = data.response?.docs || [];

  return normalize(
    "Internet Archive",
    books.map((item) => ({
      title: item.title || "Untitled",
      author: Array.isArray(item.creator)
        ? item.creator.join(", ")
        : item.creator || "",
      year: item.year || "",
      id: item.identifier || "",
      archiveId: item.identifier || "",
      isbn: item.isbn || [],
      languages: item.language || [],
      description: Array.isArray(item.description)
        ? item.description.join(" ")
        : item.description || "",
      link: item.identifier
        ? "https://archive.org/details/" +
          encodeURIComponent(item.identifier)
        : "",
      cover: item.identifier
        ? "https://archive.org/services/img/" +
          encodeURIComponent(item.identifier)
        : ""
    }))
  );
}

// ==========================================
// OPEN LIBRARY SEARCH
// ==========================================

async function searchOpenLibrary(query) {
  const url =
    "https://openlibrary.org/search.json?q=" +
    encodeURIComponent(query) +
    "&limit=25";

  const data = await fetchJSON(url);

  return normalize(
    "Open Library",
    (data.docs || []).map((item) => ({
      title: item.title || "Untitled",
      author: (item.author_name || []).slice(0, 3).join(", "),
      year: item.first_publish_year || "",
      id: item.key || "",
      archiveId: item.ia?.[0] || "",
      isbn: item.isbn || [],
      languages: item.language || [],
      cover: item.cover_i
        ? "https://covers.openlibrary.org/b/id/" +
          item.cover_i + "-M.jpg"
        : "",
      link: item.key
        ? "https://openlibrary.org" + item.key
        : "",
      description: "Open Library catalog record"
    }))
  );
}

// ==========================================
// PROJECT GUTENBERG SEARCH
// ==========================================

async function searchGutenberg(query) {
  const url =
    "https://gutendex.com/books/?search=" +
    encodeURIComponent(query);

  const data = await fetchJSON(url);

  return normalize(
    "Project Gutenberg",
    (data.results || []).map((item) => ({
      title: item.title || "Untitled",
      author: (item.authors || [])
        .map((author) => author.name)
        .join(", "),
      year: "",
      id: item.id,
      isbn: item.isbn || [],
      languages: item.languages || [],
      cover: item.formats?.["image/jpeg"] || "",
      link:
        "https://www.gutenberg.org/ebooks/" + item.id,
      pdfUrl: item.formats?.["application/pdf"] || "",
      download:
        item.formats?.["application/epub+zip"] || "",
      webReader:
        item.formats?.["text/html; charset=utf-8"] ||
        item.formats?.["text/html"] || "",
      description: "Public-domain catalog record"
    }))
  );
}

// ==========================================
// GOOGLE BOOKS SEARCH
// ==========================================

async function searchGoogleBooks(query) {
  const url =
    "https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(query) +
    "&maxResults=25";

  const data = await fetchJSON(url);

  return normalize(
    "Google Books",
    (data.items || []).map((item) => ({
      title: item.volumeInfo?.title || "Untitled",
      author: (item.volumeInfo?.authors || []).join(", "),
      year: item.volumeInfo?.publishedDate || "",
      id: item.id,
      googleId: item.id,
      isbn: (item.volumeInfo?.industryIdentifiers || [])
        .map((identifier) => identifier.identifier)
        .filter(Boolean),
      languages: item.volumeInfo?.language || "",
      cover:
        item.volumeInfo?.imageLinks?.thumbnail || "",
      link: item.volumeInfo?.infoLink || "",
      description:
        item.volumeInfo?.description || "",
      access: item.accessInfo?.viewability || ""
    }))
  );
}

// ==========================================
// BOOK CARD
// ==========================================

function createBookCard(book, index) {
  const cover = book.cover
    ? `<img loading="lazy"
         src="${escapeHTML(book.cover)}"
         alt="${escapeHTML(book.title)}">`
    : "OPEN";

  return `
    <article class="card">

      <button
        class="cover cover-button"
        type="button"
        data-open="${index}"
        aria-label="Open ${escapeHTML(book.title)}"
      >
        ${cover}
      </button>

      <h3>${escapeHTML(book.title)}</h3>

      <p class="author">
        ${escapeHTML(book.author || "Author unavailable")}
      </p>

      <p class="meta">
        ${escapeHTML(book.year || "Publication year unknown")}
      </p>

      <p class="meta">
        ${escapeHTML(book.source)}
      </p>

      <div class="actions">

        <button
          class="primary"
          type="button"
          data-open="${index}"
        >
          View options
        </button>

        <button
          type="button"
          data-save="${index}"
        >
          ♡ Save
        </button>

      </div>

    </article>
  `;
}

// ==========================================
// RENDER BOOKS
// ==========================================

function renderBooks(books) {
  if (!results) return;

  currentBooks = books;

  if (!books.length) {
    results.innerHTML =
      '<article class="welcome">No results found.</article>';
    return;
  }

  results.innerHTML = books
    .map((book, index) => createBookCard(book, index))
    .join("");

  results.querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", () => {
      const book = currentBooks[Number(button.dataset.open)];

      if (book) showBookDetails(book);
    });
  });

  results.querySelectorAll("[data-save]").forEach((button) => {
    button.addEventListener("click", () => {
      const book = currentBooks[Number(button.dataset.save)];

      if (book) saveBook(book);
    });
  });
}

// ==========================================
// SEARCH ALL SOURCES
// ==========================================


function normalizeSearchText(value) {
  return String(value ?? "").normalize("NFC").toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
}

function transliterateBengali(value) {
  const map = {
    "অ":"ô","আ":"a","ই":"i","ঈ":"i","উ":"u","ঊ":"u","ঋ":"ri","এ":"e","ঐ":"oi","ও":"o","ঔ":"ou",
    "া":"a","ি":"i","ী":"i","ু":"u","ূ":"u","ৃ":"ri","ে":"e","ৈ":"oi","ো":"o","ৌ":"ou",
    "ক":"k","খ":"kh","গ":"g","ঘ":"gh","ঙ":"ng","চ":"ch","ছ":"chh","জ":"j","ঝ":"jh","ঞ":"n",
    "ট":"ṭ","ঠ":"ṭh","ড":"ḍ","ঢ":"ḍh","ণ":"ṇ","ত":"t","থ":"th","দ":"d","ধ":"dh","ন":"n",
    "প":"p","ফ":"ph","ব":"b","ভ":"bh","ম":"m","য":"j","য়":"y","র":"r","ল":"l","শ":"sh","ষ":"ṣ","স":"s","হ":"h",
    "ড়":"ṛ","ঢ়":"ṛh","ং":"ng","ঃ":"h","ঁ":"n","ৎ":"t","্":""
  };
  return Array.from(String(value ?? "").normalize("NFC"))
    .map((char) => map[char] ?? char).join("").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function scoreBook(book, query) {
  const q = normalizeSearchText(query);
  const title = normalizeSearchText(book.title);
  const author = normalizeSearchText(book.author);
  const description = normalizeSearchText(book.description);
  const tokens = q.split(" ").filter(Boolean);
  let score = 0;

  if (title && title === q) score += 100;
  else if (title && title.replace(/\s+/g, "") === q.replace(/\s+/g, "")) score += 90;
  else if (title.startsWith(q)) score += 75;
  else if (tokens.length && tokens.every((token) => title.includes(token))) score += 60;

  const romanQuery = transliterateBengali(q);
  const romanTitle = transliterateBengali(title);
  const toConsonantSkeleton = (value) => value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase()
    .replace(/[aeiou]/g, "")
    .replace(/[^a-z0-9]/g, "");
  const querySkeleton = toConsonantSkeleton(romanQuery);
  const titleSkeleton = toConsonantSkeleton(romanTitle);

  if (
    romanQuery && romanTitle &&
    (romanTitle === romanQuery ||
      romanTitle.replace(/\s+/g, "") === romanQuery.replace(/\s+/g, "") ||
      romanTitle.includes(romanQuery) ||
      (querySkeleton.length >= 4 && querySkeleton === titleSkeleton)
    )
  ) score = Math.max(score, 55);

  if (author && author === q) score += 45;
  else if (tokens.length && author && tokens.every((token) => author.includes(token))) score += 30;
  if (description && tokens.some((token) => token.length > 2 && description.includes(token))) score += 5;

  const downrankTerms = [
    "তত্ত্ব","সমালোচনা","শব্দকোষ","গাইড","সহায়িকা","সহায়িকা",
    "notes","summary","study guide","commentary"
  ];
  const queryHasTerm = downrankTerms.some((term) => q.includes(normalizeSearchText(term)));
  const titleHasTerm = downrankTerms.some((term) => title.includes(normalizeSearchText(term)));
  if (titleHasTerm && !queryHasTerm) score -= 25;

  if (book.archiveId || book.pdfUrl || book.webReader || book.download) score += 15;
  return score;
}

function mergeBookRecords(preferred, incoming) {
  const merged = { ...incoming, ...preferred };
  for (const field of [
    "archiveId","pdfUrl","webReader","download","cover","link",
    "description","author","year","googleId"
  ]) {
    if (!merged[field] && incoming[field]) merged[field] = incoming[field];
  }
  const isbn = [
    ...(Array.isArray(preferred.isbn) ? preferred.isbn : [preferred.isbn]),
    ...(Array.isArray(incoming.isbn) ? incoming.isbn : [incoming.isbn])
  ].filter(Boolean);
  merged.isbn = [...new Set(isbn)];
  merged.languages = [...new Set([...(preferred.languages || []), ...(incoming.languages || [])])];
  return merged;
}

function compareRankedBooks(a, b) {
  const sourcePriority = {
    "Internet Archive": 0,
    "Project Gutenberg": 1,
    "Open Library": 2,
    "Google Books": 3
  };
  return b.score - a.score ||
    String(a.book.title || "").localeCompare(String(b.book.title || ""), "bn") ||
    (sourcePriority[a.book.source] ?? 99) - (sourcePriority[b.book.source] ?? 99) ||
    String(a.book.id || "").localeCompare(String(b.book.id || ""));
}

function rankAndMergeBooks(books, query) {
  const ranked = books.map((book) => ({ book, score: scoreBook(book, query) }))
    .sort(compareRankedBooks);
  const groups = [];

  for (const entry of ranked) {
    const keys = getBookDuplicateKeys(entry.book);
    const matches = groups.filter((group) => keys.some((key) => group.keys.has(key)));
    if (!matches.length) {
      groups.push({ book: entry.book, score: entry.score, keys: new Set(keys) });
      continue;
    }
    const target = matches[0];
    target.book = mergeBookRecords(target.book, entry.book);
    target.score = Math.max(target.score, entry.score);
    keys.forEach((key) => target.keys.add(key));
    for (let i = 1; i < matches.length; i++) {
      const extra = matches[i];
      target.book = mergeBookRecords(target.book, extra.book);
      target.score = Math.max(target.score, extra.score);
      extra.keys.forEach((key) => target.keys.add(key));
      groups.splice(groups.indexOf(extra), 1);
    }
  }
  return groups.sort(compareRankedBooks)
    .map((group) => group.book);
}

async function runSearch(query) {
  if (!results || !statusEl) return;
  const thisSearch = ++searchSequence;
  const title = $("#resultsTitle");
  if (title) title.textContent = "Search results";
  updateStatus("Searching across four libraries...");
  results.innerHTML = '<article class="welcome">Searching...</article>';
  currentBooks = [];

  const providers = [
    ["Internet Archive", searchArchive],
    ["Open Library", searchOpenLibrary],
    ["Project Gutenberg", searchGutenberg],
    ["Google Books", searchGoogleBooks]
  ];
  const collectedBooks = [];
  const selectedLanguage = $("#language")?.value || "";
  let completed = 0;
  let failed = 0;

  const jobs = providers.map(async ([name, searchFunction]) => {
    try {
      const books = await searchFunction(query);
      if (thisSearch !== searchSequence) return;
      for (const book of books) {
        if (!selectedLanguage || book.languages.includes(selectedLanguage)) collectedBooks.push(book);
      }
    } catch (error) {
      failed++;
      console.warn(name + " search failed:", error);
    } finally {
      if (thisSearch === searchSequence) {
        completed++;
        const rankedBooks = rankAndMergeBooks(collectedBooks, query);
        renderBooks(rankedBooks);
        updateStatus(
          `${rankedBooks.length} books found · ${completed}/4 sources checked` +
          (failed ? ` · ${failed} unavailable` : "")
        );
      }
    }
  });

  await Promise.allSettled(jobs);
  if (thisSearch !== searchSequence) return;
  const finalBooks = rankAndMergeBooks(collectedBooks, query);
  renderBooks(finalBooks);

  if (!finalBooks.length) {
    results.innerHTML = '<article class="welcome">No results found. Try another title or author.</article>';
    updateStatus(
      failed === 4 ? "All sources are unavailable. Check your connection." :
      selectedLanguage ? "No matching books found for the selected language." :
      "Search completed. No matching books found."
    );
  }
}

// ==========================================
// SEARCH FORM
// ==========================================

if (searchForm && queryInput) {
  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const query = queryInput.value.trim();

    if (!query) return;

    runSearch(query);
  });
} else {
  console.error("OpenShelf: Search form or input is missing.");
}

// ==========================================
// FIND ACCESSIBLE ARCHIVE PDF
// ==========================================

async function findArchivePdf(identifier) {
  if (!/^[a-zA-Z0-9._-]+$/.test(identifier)) {
    throw new Error("Invalid Archive identifier");
  }

  const url =
    "https://archive.org/metadata/" +
    encodeURIComponent(identifier);

  const data = await fetchJSON(url, 20000);
  const metadata = data.metadata || {};

  const restricted =
    metadata["access-restricted-item"] === true ||
    metadata["access-restricted-item"] === "true" ||
    metadata.is_dark === "true" ||
    (
      Array.isArray(metadata.collection) &&
      metadata.collection.includes("inlibrary")
    );

  if (restricted) {
    throw new Error("Restricted item");
  }

  const files = Array.isArray(data.files) ? data.files : [];
  const candidates = files.filter((file) => {
    const name = String(file.name || "").toLowerCase();
    const format = String(file.format || "").toLowerCase();

    return (
      name.endsWith(".pdf") &&
      format.includes("pdf") &&
      file.private !== true &&
      file.private !== "true" &&
      file.encrypted !== true &&
      file.encrypted !== "true"
    );
  });

  candidates.sort((a, b) => {
    const sizeA = Number(a.size);
    const sizeB = Number(b.size);
    const validA = Number.isFinite(sizeA) && sizeA > 0;
    const validB = Number.isFinite(sizeB) && sizeB > 0;

    if (validA && validB) return sizeA - sizeB;
    if (validA) return -1;
    if (validB) return 1;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });

  const pdf = candidates[0];

  if (!pdf) {
    throw new Error("No accessible PDF found");
  }

  const encodedName = String(pdf.name)
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  return (
    "https://archive.org/download/" +
    encodeURIComponent(identifier) +
    "/" +
    encodedName
  );
}

// ==========================================
// ARCHIVE PDF PROXY
// ==========================================

function createProxyUrl(originalUrl) {
  const proxy = new URL(PDF_PROXY);
  proxy.searchParams.set("url", originalUrl);

  return proxy.toString();
}

// ==========================================
// OPEN BOOK IN OPENSHELF READER
// ==========================================

async function openBookReader(book) {
  const button = $("#openReaderButton");
  const notice = $("#readerNotice");

  if (notice) {
    notice.hidden = true;
    notice.textContent = "";
    notice.replaceChildren();
  }

  if (button) {
    button.disabled = true;
    button.textContent = "PDF খোঁজা হচ্ছে...";
  }

  try {
    let pdfUrl = "";
    let pdfSource = book.source || "";

    if (book.pdfUrl) {
      pdfUrl = book.pdfUrl;
    } else if (book.archiveId) {
      pdfUrl = await findArchivePdf(book.archiveId);
      pdfSource = "Internet Archive";
    } else {
      throw new Error("No direct PDF available");
    }

    const parsed = new URL(pdfUrl);

    if (parsed.protocol !== "https:") {
      throw new Error("Unsafe PDF URL");
    }

    const host = parsed.hostname.toLowerCase();
    const isArchive =
      host === "archive.org" ||
      host.endsWith(".archive.org");
    const isGutenberg =
      host === "gutenberg.org" ||
      host.endsWith(".gutenberg.org");

    if (!isArchive && !isGutenberg) {
      throw new Error("Unsupported PDF host");
    }

    const readerPdfUrl = isArchive
      ? createProxyUrl(pdfUrl)
      : pdfUrl;

    const sourceUrl = book.archiveId
      ? "https://archive.org/details/" +
        encodeURIComponent(book.archiveId)
      : book.link || "";

    const params = new URLSearchParams({
      mode: "pdf",
      title: book.title || "OpenShelf Reader",
      url: readerPdfUrl,
      source: pdfSource,
      sourceUrl
    });

    window.location.href =
      "./reader.html?" + params.toString();
  } catch (error) {
    console.warn("Reader error:", error);

    if (notice) {
      notice.textContent =
        "এই বইটির জন্য সরাসরি PDF পাওয়া যায়নি। মূল উৎসে বইটি খুলে দেখতে পারো। ";

      if (book.link && /^https:\/\//i.test(book.link)) {
        const link = document.createElement("a");
        link.href = book.link;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open at Source";
        notice.appendChild(link);
      }

      notice.hidden = false;
    }

    if (button) {
      button.disabled = false;
      button.textContent = "Read in OpenShelf";
    }
  }
}

// ==========================================
// BOOK DETAILS
// ==========================================

function showBookDetails(book) {
  if (!detailBody || !dialog) {
    console.error("OpenShelf: Details dialog is missing.");
    return;
  }

  detailBody.innerHTML = `
    ${
      book.cover
        ? `<img class="detailcover"
             src="${escapeHTML(book.cover)}"
             alt="${escapeHTML(book.title)}">`
        : ""
    }

    <h2>${escapeHTML(book.title)}</h2>

    <p>
      ${escapeHTML(book.author || "Author unavailable")}
      ·
      ${escapeHTML(book.year || "")}
    </p>

    <p>
      ${escapeHTML(
        String(book.description || "No description available.")
          .slice(0, 700)
      )}
    </p>

    <div style="clear:both"></div>

    <div class="note">
      OpenShelf-এর নিজস্ব PDF Reader-এ বই খোলার চেষ্টা করা হবে।
      DRM বা ধার নেওয়ার সীমাবদ্ধতা বাইপাস করা হয় না।
    </div>

    <p id="readerNotice" class="reader-notice" role="status" hidden></p>

    <div class="actions">

      <button
        class="primary"
        id="openReaderButton"
        type="button"
      >
        Read in OpenShelf
      </button>

      ${
        book.link
          ? `<a target="_blank"
               rel="noopener noreferrer"
               href="${escapeHTML(book.link)}">
               Source record ↗
             </a>`
          : ""
      }

      ${
        book.download
          ? `<a target="_blank"
               rel="noopener noreferrer"
               href="${escapeHTML(book.download)}">
               EPUB source ↗
             </a>`
          : ""
      }

    </div>
  `;

  const openButton = $("#openReaderButton");

  if (openButton) {
    openButton.addEventListener("click", () => {
      openBookReader(book);
    });
  }

  if (!dialog.open) {
    dialog.showModal();
  }
}

// ==========================================
// CLOSE DETAILS
// ==========================================

const closeButton = $("#closeDialog");

if (closeButton && dialog) {
  closeButton.addEventListener("click", () => {
    dialog.close();
  });
}

// ==========================================
// INDEXEDDB
// ==========================================

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("openshelf", 1);
    let settled = false;

    const timeoutId = setTimeout(() => {
      finish(reject, new Error("Opening My Shelf timed out."));
    }, 10000);

    function finish(callback, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      callback(value);
    }

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("saved")) {
        db.createObjectStore("saved", {
          keyPath: "key"
        });
      }
    };

    request.onblocked = () => {
      finish(reject, new Error("My Shelf is blocked by another open tab."));
    };

    request.onsuccess = () => {
      const db = request.result;

      if (settled) {
        db.close();
        return;
      }

      db.onversionchange = () => db.close();
      finish(resolve, db);
    };

    request.onerror = () => {
      finish(
        reject,
        request.error || new Error("Could not open My Shelf.")
      );
    };
  });
}

function watchShelfTransaction(transaction, db, onComplete, onError) {
  let settled = false;

  function finish(callback) {
    if (settled) return;
    settled = true;
    db.close();
    callback();
  }

  transaction.oncomplete = () => finish(onComplete);
  transaction.onerror = () => finish(onError);
  transaction.onabort = () => finish(onError);
}

// ==========================================
// SAVE BOOK
// ==========================================

async function saveBook(book) {
  if (!book || !book.source || !book.id) {
    updateShelfMessage("This book cannot be saved because its catalog ID is missing.", true);
    return;
  }

  try {
    const db = await openDatabase();
    const transaction = db.transaction("saved", "readwrite");

    transaction.objectStore("saved").put({
      key: book.source + "|" + book.id,
      title: book.title || "Untitled",
      author: book.author || "",
      link: book.link || "",
      cover: book.cover || "",
      source: book.source
    });

    watchShelfTransaction(
      transaction,
      db,
      () => {
        loadShelf();
        updateStatus("Book saved to My Shelf.");
      },
      () => {
        updateShelfMessage("Could not save this book. Check device storage and try again.", true);
      }
    );
  } catch (error) {
    console.error("Save failed:", error);
    updateShelfMessage("My Shelf could not be opened. Check browser storage settings.", true);
  }
}

// ==========================================
// REMOVE SAVED BOOK
// ==========================================

async function removeSavedBook(key, title) {
  if (!key || !window.confirm("Remove “" + (title || "this book") + "” from My Shelf?")) {
    return;
  }

  try {
    const db = await openDatabase();
    const transaction = db.transaction("saved", "readwrite");

    transaction.objectStore("saved").delete(key);

    watchShelfTransaction(
      transaction,
      db,
      () => {
        loadShelf();
        updateStatus("Book removed from My Shelf.");
      },
      () => {
        updateShelfMessage("Could not remove this book. Please try again.", true);
      }
    );
  } catch (error) {
    console.error("Remove saved book failed:", error);
    updateShelfMessage("My Shelf could not be updated. Please try again.", true);
  }
}

// ==========================================
// MY SHELF HELPERS
// ==========================================

function updateShelfMessage(message, isError = false) {
  const shelf = $("#shelf");
  if (!shelf) return;

  shelf.innerHTML = '<p class="' + (isError ? "shelf-error" : "shelf-empty") + '" role="status">' +
    escapeHTML(message) + "</p>";
}

function createShelfCard(book) {
  const cover = book.cover
    ? '<div class="shelf-cover"><img loading="lazy" src="' +
      escapeHTML(book.cover) + '" alt=""></div>'
    : '<div class="shelf-cover" aria-hidden="true">O</div>';

  const sourceLink = /^https:\/\//i.test(book.link || "")
    ? '<a href="' + escapeHTML(book.link) + '" target="_blank" rel="noopener noreferrer">Source record</a>'
    : "";

  return '<article class="shelf-card">' +
    cover +
    '<div class="shelf-info">' +
      '<h3 class="shelf-title">' + escapeHTML(book.title || "Untitled") + '</h3>' +
      '<p class="shelf-author">' + escapeHTML(book.author || "Author unavailable") + '</p>' +
      '<p class="shelf-source">' + escapeHTML(book.source || "Unknown source") + '</p>' +
      '<div class="shelf-actions">' +
        sourceLink +
        '<button class="shelf-remove" type="button" data-remove-key="' +
          escapeHTML(book.key) + '" data-remove-title="' + escapeHTML(book.title || "this book") +
          '" aria-label="Remove ' + escapeHTML(book.title || "book") + ' from My Shelf">Remove</button>' +
      '</div>' +
    '</div>' +
  '</article>';
}

// ==========================================
// LOAD MY SHELF
// ==========================================

async function loadShelf() {
  const shelf = $("#shelf");
  const count = $("#shelfCount");

  if (!shelf) return;

  try {
    const db = await openDatabase();
    const transaction = db.transaction("saved", "readonly");
    const request = transaction.objectStore("saved").getAll();

    let transactionSettled = false;

    function finishTransaction() {
      if (transactionSettled) return false;
      transactionSettled = true;
      db.close();
      return true;
    }

    request.onsuccess = () => {
      const books = (request.result || []).sort((a, b) =>
        String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" })
      );

      if (count) {
        count.textContent = books.length + (books.length === 1 ? " book" : " books");
      }

      shelf.innerHTML = books.length
        ? books.map(createShelfCard).join("")
        : '<p class="shelf-empty">Your shelf is empty. Save a book from the search results to keep it here.</p>';

      shelf.querySelectorAll(".shelf-cover img").forEach((image) => {
        image.addEventListener("error", () => {
          image.parentElement.textContent = "O";
          image.parentElement.setAttribute("aria-hidden", "true");
        }, { once: true });
      });

      shelf.querySelectorAll("[data-remove-key]").forEach((button) => {
        button.addEventListener("click", () => {
          removeSavedBook(button.dataset.removeKey, button.dataset.removeTitle);
        });
      });

      finishTransaction();
    };

    request.onerror = () => {
      if (!finishTransaction()) return;
      console.error("Could not load saved books:", request.error);
      updateShelfMessage("Saved books could not be loaded. Check browser storage permissions and reload.", true);
      if (count) count.textContent = "— books";
    };

    transaction.onerror = () => {
      if (!finishTransaction()) return;
      updateShelfMessage("My Shelf could not be read. Please reload the page.", true);
      if (count) count.textContent = "— books";
    };

    transaction.onabort = () => {
      if (!finishTransaction()) return;
      updateShelfMessage("My Shelf could not be read. Please reload the page.", true);
      if (count) count.textContent = "— books";
    };
  } catch (error) {
    console.error("Shelf could not be loaded:", error);
    updateShelfMessage("My Shelf is unavailable in this browser. Check storage settings.", true);
    if (count) count.textContent = "— books";
  }
}

// ==========================================
// SERVICE WORKER
// ==========================================

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch((error) => {
        console.warn(
          "Service Worker registration failed:",
          error
        );
      });
  });
}

// ==========================================
// START APPLICATION
// ==========================================

loadShelf();

console.log("OpenShelf application initialized.");
