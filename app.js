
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
// INITIALIZATION
// ==========================================

if (!results || !statusEl || !searchForm || !queryInput) {
  console.error("OpenShelf: Required HTML elements are missing.");
}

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
    source
  }));
}

async function fetchJSON(url, timeout = 15000) {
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
// INSTALL PWA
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
// INTERNET ARCHIVE
// ==========================================

async function searchArchive(query) {
  const searchQuery =
    "(" + query + ") AND mediatype:(texts)";

  const url =
    "https://archive.org/advancedsearch.php?q=" +
    encodeURIComponent(searchQuery) +
    "&fl[]=identifier,title,creator,year,description" +
    "&rows=20&page=1&output=json";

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
      description: item.description || "",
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
// OPEN LIBRARY
// ==========================================

async function searchOpenLibrary(query) {
  const url =
    "https://openlibrary.org/search.json?q=" +
    encodeURIComponent(query) +
    "&limit=20";

  const data = await fetchJSON(url);

  return normalize(
    "Open Library",
    (data.docs || []).map((item) => ({
      title: item.title || "Untitled",
      author: (item.author_name || []).slice(0, 3).join(", "),
      year: item.first_publish_year || "",
      id: item.key || "",
      archiveId: item.ia?.[0] || "",
      cover: item.cover_i
        ? "https://covers.openlibrary.org/b/id/" +
          item.cover_i +
          "-M.jpg"
        : "",
      link: item.key
        ? "https://openlibrary.org" + item.key
        : "",
      description: "Open Library catalog record"
    }))
  );
}

// ==========================================
// PROJECT GUTENBERG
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
      cover: item.formats?.["image/jpeg"] || "",
      link:
        "https://www.gutenberg.org/ebooks/" + item.id,
      pdfUrl: item.formats?.["application/pdf"] || "",
      download:
        item.formats?.["application/epub+zip"] || "",
      webReader:
        item.formats?.["text/html; charset=utf-8"] ||
        item.formats?.["text/html"] ||
        "",
      description: "Public-domain catalog record"
    }))
  );
}

// ==========================================
// GOOGLE BOOKS
// ==========================================

async function searchGoogleBooks(query) {
  const url =
    "https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(query) +
    "&maxResults=20";

  const data = await fetchJSON(url);

  return normalize(
    "Google Books",
    (data.items || []).map((item) => ({
      title: item.volumeInfo?.title || "Untitled",
      author: (item.volumeInfo?.authors || []).join(", "),
      year: item.volumeInfo?.publishedDate || "",
      id: item.id,
      googleId: item.id,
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
    ? `<img loading="lazy" src="${escapeHTML(book.cover)}" alt="">`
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
// RENDER SEARCH RESULTS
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
// SEARCH ALL PROVIDERS
// ==========================================

async function runSearch(query) {
  if (!results || !statusEl) return;

  const thisSearch = ++searchSequence;

  const title = $("#resultsTitle");

  if (title) {
    title.textContent = "Search results";
  }

  updateStatus("Searching across four libraries...");

  results.innerHTML =
    '<article class="welcome">Searching...</article>';

  currentBooks = [];

  const providers = [
    ["Internet Archive", searchArchive],
    ["Open Library", searchOpenLibrary],
    ["Project Gutenberg", searchGutenberg],
    ["Google Books", searchGoogleBooks]
  ];

  const allBooks = [];
  const seen = new Set();

  let completed = 0;
  let failed = 0;

  const jobs = providers.map(async ([name, searchFunction]) => {
    try {
      const books = await searchFunction(query);

      if (thisSearch !== searchSequence) return;

      for (const book of books) {
        const key =
          (book.title || "").toLowerCase().trim() +
          "|" +
          (book.author || "").toLowerCase().trim();

        if (!seen.has(key)) {
          seen.add(key);
          allBooks.push(book);
        }
      }

    } catch (error) {
      failed++;
      console.warn(name + " search failed:", error);

    } finally {
      if (thisSearch === searchSequence) {
        completed++;

        renderBooks(allBooks);

        updateStatus(
          `${allBooks.length} books found · ` +
          `${completed}/4 sources checked` +
          (failed ? ` · ${failed} unavailable` : "")
        );
      }
    }
  });

  await Promise.allSettled(jobs);

  if (thisSearch !== searchSequence) return;

  if (!allBooks.length) {
    results.innerHTML =
      '<article class="welcome">' +
      "No results found. Try another title or author." +
      "</article>";

    updateStatus(
      failed === 4
        ? "All sources are currently unavailable. Check your internet connection."
        : "Search completed. No matching books found."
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
}

// ==========================================
// FIND PUBLIC INTERNET ARCHIVE PDF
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
    metadata["access-restricted-item"] ||
    metadata.is_dark === "true" ||
    (
      Array.isArray(metadata.collection) &&
      metadata.collection.includes("inlibrary")
    );

  if (restricted) {
    throw new Error("Restricted item");
  }

  const files = data.files || [];

  const pdf = files.find((file) => {
    const name = String(file.name || "").toLowerCase();

    const format = String(file.format || "").toLowerCase();

    return (
      name.endsWith(".pdf") &&
      format.includes("pdf") &&
      file.private !== "true" &&
      file.encrypted !== "true"
    );
  });

  if (!pdf) {
    throw new Error("No accessible PDF found");
  }

  return (
    "https://archive.org/download/" +
    encodeURIComponent(identifier) +
    "/" +
    encodeURIComponent(pdf.name)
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
// OPEN PDF IN OPENSHELF READER
// ==========================================

async function openBookReader(book) {
  const button = $("#openReaderButton");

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

    alert(
      "এই বইটির জন্য সরাসরি ও অনুমোদিত PDF পাওয়া যায়নি। " +
      "বইটির মূল তথ্য দেখতে Source record ব্যবহার করতে পারো।"
    );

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
             alt="">`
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
// INDEXEDDB - SAVED BOOKS
// ==========================================

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("openshelf", 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("saved")) {
        db.createObjectStore("saved", {
          keyPath: "key"
        });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(request.error);
  });
}

// ==========================================
// SAVE BOOK
// ==========================================

async function saveBook(book) {
  try {
    const db = await openDatabase();

    const transaction = db.transaction(
      "saved",
      "readwrite"
    );

    transaction.objectStore("saved").put({
      key: book.source + "|" + book.id,
      title: book.title,
      author: book.author,
      link: book.link,
      source: book.source
    });

    transaction.oncomplete = () => {
      db.close();
      loadShelf();
      updateStatus("Book saved to My Shelf.");
    };

    transaction.onerror = () => {
      db.close();
      alert("বইটি Save করা যায়নি। আবার চেষ্টা করো।");
    };

  } catch (error) {
    console.error("Save failed:", error);
    alert("Saved books খুলতে সমস্যা হয়েছে।");
  }
}

// ==========================================
// LOAD MY SHELF
// ==========================================

async function loadShelf() {
  const shelf = $("#shelf");

  if (!shelf) return;

  try {
    const db = await openDatabase();

    const transaction = db.transaction(
      "saved",
      "readonly"
    );

    const request = transaction
      .objectStore("saved")
      .getAll();

    request.onsuccess = () => {
      const books = request.result || [];

      shelf.innerHTML = books.length
        ? books.map((book) => `
            <a
              class="shelfitem"
              target="_blank"
              rel="noopener noreferrer"
              href="${escapeHTML(book.link || "#")}"
            >
              ${escapeHTML(book.title)}
              ·
              ${escapeHTML(book.source)}
            </a>
          `).join("")
        : '<p class="muted">No saved books yet.</p>';

      db.close();
    };

    request.onerror = () => {
      console.warn("Could not load saved books.");
      db.close();
    };

  } catch (error) {
    console.warn("Shelf could not be loaded:", error);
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
;

    alert(
      "এই বইটির জন্য সরাসরি ও অনুমোদিত PDF পাওয়া যায়নি। " +
      "বইটির মূল তথ্য দেখতে Source record ব্যবহার করতে পারো।"
    );

    if (button) {
      button.disabled = false;
      button.textContent = "Read in OpenShelf";
    }
  }
}

// ------------------------------
// BOOK DETAILS
// ------------------------------

function show(book) {
  const detailBody = $("#detailBody");

  if (!detailBody || !dialog) {
    console.error("OpenShelf: Details dialog is missing.");
    return;
  }

  detailBody.innerHTML = `
    ${
      book.cover
        ? `<img class="detailcover" src="${esc(book.cover)}" alt="">`
        : ""
    }

    <h2>${esc(book.title || "Untitled")}</h2>

    <p>
      ${esc(book.author || "Author unavailable")}
      ·
      ${esc(book.year || "")}
    </p>

    <p>
      ${esc(
        (book.description || "No description available.").slice(0, 700)
      )}
    </p>

    <div style="clear:both"></div>

    <div class="note">
      OpenShelf-এর নিজস্ব PDF Reader-এ বই খোলার চেষ্টা করা হবে।
      DRM বা ধার নেওয়ার সীমাবদ্ধতা বাইপাস করা হয় না।
    </div>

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
          ? `<a target="_blank" rel="noopener noreferrer"
              href="${esc(book.link)}">
              Source record ↗
            </a>`
          : ""
      }

      ${
        book.download
          ? `<a target="_blank" rel="noopener noreferrer"
              href="${esc(book.download)}">
              EPUB source ↗
            </a>`
          : ""
      }

    </div>
  `;

  const openButton = $("#openReaderButton");

  if (openButton) {
    openButton.addEventListener("click", () => {
      openReader(book);
    });
  }

  if (!dialog.open) {
    dialog.showModal();
  }
}

const closeButton = $("#closeDialog");

if (closeButton && dialog) {
  closeButton.addEventListener("click", () => {
    dialog.close();
  });
}

// ------------------------------
// SEARCH ALL SOURCES
// ------------------------------

async function runSearch(query) {
  if (!results || !statusEl) return;

  const thisSearch = ++searchSequence;

  $("#resultsTitle").textContent = "Search results";

  statusEl.textContent = "Searching…";

  results.innerHTML =
    '<article class="welcome">Searching…</article>';

  current = [];

  const providers = [
    ["Internet Archive", searchArchive],
    ["Open Library", searchOpen],
    ["Project Gutenberg", searchGutenberg],
    ["Google Books", searchGoogle]
  ];

  let completed = 0;
  let failed = 0;

  const all = [];
  const seen = new Set();

  const jobs = providers.map(async ([name, searchFunction]) => {
    try {
      const items = await searchFunction(query);

      if (thisSearch !== searchSequence) return;

      for (const book of items) {
        const key =
          (book.title || "").toLowerCase().trim() +
          "|" +
          (book.author || "").toLowerCase().trim();

        if (!seen.has(key)) {
          seen.add(key);
          all.push(book);
        }
      }

    } catch (error) {
      if (thisSearch === searchSequence) {
        failed++;
      }

      console.warn(name + " search failed:", error);

    } finally {
      if (thisSearch === searchSequence) {
        completed++;

        render(all);

        statusEl.textContent =
          `${all.length} books found · ` +
          `${completed}/4 sources checked` +
          (
            failed
              ? ` · ${failed} source(s) unavailable`
              : ""
          );
      }
    }
  });

  await Promise.allSettled(jobs);

  if (thisSearch !== searchSequence) return;

  if (!all.length) {
    results.innerHTML =
      '<article class="welcome">' +
      'No results found. Try another title or author.' +
      '</article>';

    if (failed === 4) {
      statusEl.textContent =
        "Sources could not be reached. " +
        "Check your connection and try again.";
    }
  }
}

// ------------------------------
// SEARCH FORM
// ------------------------------

if (searchForm && queryInput) {
  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const query = queryInput.value.trim();

    if (query) {
      runSearch(query);
    }
  });
}

// ------------------------------
// SAVED BOOKS - INDEXEDDB
// ------------------------------

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("openshelf", 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("saved")) {
        db.createObjectStore("saved", {
          keyPath: "key"
        });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });
}

async function save(book) {
  try {
    const db = await openDB();

    const transaction = db.transaction(
      "saved",
      "readwrite"
    );

    transaction.objectStore("saved").put({
      key: book.source + "|" + book.id,
      title: book.title,
      author: book.author,
      link: book.link,
      source: book.source
    });

    transaction.oncomplete = () => {
      loadShelf();
    };

    transaction.onerror = () => {
      console.error("Could not save book:", transaction.error);
      alert("বইটি Save করা যায়নি। আবার চেষ্টা করো।");
    };

  } catch (error) {
    console.error("Save failed:", error);
    alert("Saved books খুলতে সমস্যা হয়েছে।");
  }
}

// ------------------------------
// LOAD SAVED BOOKS
// ------------------------------

async function loadShelf() {
  const shelf = $("#shelf");

  if (!shelf) return;

  try {
    const db = await openDB();

    const transaction = db.transaction(
      "saved",
      "readonly"
    );

    const request = transaction
      .objectStore("saved")
      .getAll();

    request.onsuccess = () => {
      const books = request.result || [];

      shelf.innerHTML = books.length
        ? books.map((book) => `
            <a
              class="shelfitem"
              target="_blank"
              rel="noopener noreferrer"
              href="${esc(book.link)}"
            >
              ${esc(book.title)}
              ·
              ${esc(book.source)}
            </a>
          `).join("")
        : '<p class="muted">No saved books yet.</p>';
    };

    request.onerror = () => {
      console.error("Could not load saved books.");
    };

  } catch (error) {
    console.warn("Shelf could not be loaded:", error);
  }
}

loadShelf();

// ------------------------------
// SERVICE WORKER
// ------------------------------

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch((error) => {
        console.warn("Service Worker registration failed:", error);
      });
  });
}
nce) {
        completed++;
        render(all);

        statusEl.textContent =
          `${all.length} books found · ${completed}/4 sources checked` +
          (failed ? ` · ${failed} source(s) unavailable` : "");
      }
    }
  });

  await Promise.allSettled(jobs);

  if (thisSearch === searchSequence && !all.length) {
    results.innerHTML =
      '<article class="welcome">No results found. Try another title or author.</article>';

    if (failed === 4) {
      statusEl.textContent =
        "Sources could not be reached. Check your connection and try again.";
    }
  }
}

$("#searchForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("#query").value.trim();
  if (q) runSearch(q);
};

async function save(book) {
  const db = await openDB();
  const tx = db.transaction("saved", "readwrite");

  tx.objectStore("saved").put({
    key: book.source + "|" + book.id,
    title: book.title,
    author: book.author,
    link: book.link,
    source: book.source
  });

  tx.oncomplete = loadShelf;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("openshelf", 1);

    req.onupgradeneeded = () => {
      req.result.createObjectStore("saved", { keyPath: "key" });
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadShelf() {
  try {
    const db = await openDB();
    const tx = db.transaction("saved", "readonly");
    const req = tx.objectStore("saved").getAll();

    req.onsuccess = () => {
      $("#shelf").innerHTML = req.result.length
        ? req.result.map((x) =>
            `<a class="shelfitem" target="_blank" rel="noopener"
              href="${esc(x.link)}">
              ${esc(x.title)} · ${esc(x.source)}
            </a>`
          ).join("")
        : '<p class="muted">No saved books yet.</p>';
    };
  } catch (error) {
    console.warn("Shelf could not be loaded:", error);
  }
}

loadShelf();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
ticle>';

    if (failed === 4) {
      statusEl.textContent =
        "Sources could not be reached. Check your connection and try again.";
    }
  }
}

$("#searchForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("#query").value.trim();
  if (q) runSearch(q);
};

async function save(book) {
  const db = await openDB();
  const tx = db.transaction("saved", "readwrite");

  tx.objectStore("saved").put({
    key: book.source + "|" + book.id,
    title: book.title,
    author: book.author,
    link: book.link,
    source: book.source
  });

  tx.oncomplete = loadShelf;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("openshelf", 1);

    req.onupgradeneeded = () => {
      req.result.createObjectStore("saved", { keyPath: "key" });
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadShelf() {
  try {
    const db = await openDB();
    const tx = db.transaction("saved", "readonly");
    const req = tx.objectStore("saved").getAll();

    req.onsuccess = () => {
      $("#shelf").innerHTML = req.result.length
        ? req.result.map((x) =>
            `<a class="shelfitem" target="_blank" rel="noopener"
              href="${esc(x.link)}">
              ${esc(x.title)} · ${esc(x.source)}
            </a>`
          ).join("")
        : '<p class="muted">No saved books yet.</p>';
    };
  } catch (error) {
    console.warn("Shelf could not be loaded:", error);
  }
}

loadShelf();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
