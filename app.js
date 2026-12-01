
const $ = (selector) => document.querySelector(selector);

const results = $("#results");
const statusEl = $("#status");
const dialog = $("#details");
const searchForm = $("#searchForm");
const queryInput = $("#query");
const PDF_PROXY =
  "https://openshelf-pdf-proxydfa.tamimhasansiyam.workers.dev/";

let deferredPrompt = null;
let current = [];
let searchSequence = 0;

if (!results || !statusEl || !searchForm || !queryInput) {
  console.error("OpenShelf: Required HTML elements are missing.");
}

// ------------------------------
// INSTALL APP
// ------------------------------

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;

  const installButton = $("#installBtn");
  if (installButton) installButton.hidden = false;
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

// ------------------------------
// HELPERS
// ------------------------------

const esc = (value) =>
  String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));

function normalize(source, items) {
  return items.map((item) => ({
    ...item,
    source
  }));
}

async function json(url, timeoutMs = 15000) {
  const controller = new AbortController();

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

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

// ------------------------------
// INTERNET ARCHIVE SEARCH
// ------------------------------

async function searchArchive(query) {
  const url =
    "https://archive.org/advancedsearch.php?q=" +
    encodeURIComponent(
      "(" + query + ") AND mediatype:(texts)"
    ) +
    "&fl[]=identifier,title,creator,year,description" +
    "&rows=20&page=1&output=json";

  const data = await json(url);

  return normalize(
    "Internet Archive",
    (data.response?.docs || []).map((item) => ({
      title: item.title,
      author: Array.isArray(item.creator)
        ? item.creator.join(", ")
        : item.creator,
      year: item.year,
      id: item.identifier,
      description: item.description,
      link:
        "https://archive.org/details/" +
        encodeURIComponent(item.identifier),
      archiveId: item.identifier,
      cover:
        "https://archive.org/services/img/" +
        encodeURIComponent(item.identifier)
    }))
  );
}

// ------------------------------
// OPEN LIBRARY SEARCH
// ------------------------------

async function searchOpen(query) {
  const url =
    "https://openlibrary.org/search.json?q=" +
    encodeURIComponent(query) +
    "&limit=20";

  const data = await json(url);

  return normalize(
    "Open Library",
    (data.docs || []).map((item) => ({
      title: item.title,
      author: (item.author_name || [])
        .slice(0, 2)
        .join(", "),
      year: item.first_publish_year,
      id: item.key,
      archiveId: item.ia?.[0] || "",
      cover: item.cover_i
        ? "https://covers.openlibrary.org/b/id/" +
          item.cover_i +
          "-M.jpg"
        : null,
      link: "https://openlibrary.org" + item.key,
      description: "Open Library catalog record"
    }))
  );
}

// ------------------------------
// PROJECT GUTENBERG SEARCH
// ------------------------------

async function searchGutenberg(query) {
  const url =
    "https://gutendex.com/books/?search=" +
    encodeURIComponent(query);

  const data = await json(url);

  return normalize(
    "Project Gutenberg",
    (data.results || []).map((item) => ({
      title: item.title,
      author: (item.authors || [])
        .map((author) => author.name)
        .join(", "),
      year: "",
      id: item.id,
      cover: item.formats?.["image/jpeg"] || null,
      link:
        "https://www.gutenberg.org/ebooks/" +
        item.id,
      pdfUrl: item.formats?.["application/pdf"] || "",
      webReader:
        item.formats?.["text/html; charset=utf-8"] ||
        item.formats?.["text/html"] ||
        "",
      download:
        item.formats?.["application/epub+zip"] || "",
      description: "Public-domain catalog record"
    }))
  );
}

// ------------------------------
// GOOGLE BOOKS SEARCH
// ------------------------------

async function searchGoogle(query) {
  const url =
    "https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(query) +
    "&maxResults=20";

  const data = await json(url);

  return normalize(
    "Google Books",
    (data.items || []).map((item) => ({
      title: item.volumeInfo?.title,
      author: (item.volumeInfo?.authors || []).join(", "),
      year: item.volumeInfo?.publishedDate,
      id: item.id,
      cover:
        item.volumeInfo?.imageLinks?.thumbnail || null,
      link: item.volumeInfo?.infoLink || "",
      googleId: item.id,
      description: item.volumeInfo?.description,
      access: item.accessInfo?.viewability
    }))
  );
}

// ------------------------------
// BOOK CARDS
// ------------------------------

function card(book, index) {
  return `
    <article class="card">

      <button
        class="cover cover-button"
        type="button"
        data-open="${index}"
        aria-label="Open ${esc(book.title)}"
      >
        ${
          book.cover
            ? `<img loading="lazy" src="${esc(book.cover)}" alt="">`
            : "OPEN"
        }
      </button>

      <h3>${esc(book.title || "Untitled")}</h3>

      <p class="author">
        ${esc(book.author || "Author unavailable")}
      </p>

      <p class="meta">
        ${esc(book.year || "Publication year unknown")}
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

function render(items) {
  if (!results) return;

  current = items;

  results.innerHTML = items.length
    ? items.map(card).join("")
    : '<article class="welcome">No results found.</article>';

  results.querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", () => {
      const book = current[Number(button.dataset.open)];
      if (book) show(book);
    });
  });

  results.querySelectorAll("[data-save]").forEach((button) => {
    button.addEventListener("click", () => {
      const book = current[Number(button.dataset.save)];
      if (book) save(book);
    });
  });
}

// ------------------------------
// FIND INTERNET ARCHIVE PDF
// ------------------------------

async function findArchivePdf(identifier) {
  if (!/^[a-zA-Z0-9._-]+$/.test(identifier)) {
    throw new Error("Invalid archive identifier");
  }

  const url =
    "https://archive.org/metadata/" +
    encodeURIComponent(identifier);

  const data = await json(url, 20000);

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
    const name = String(file.name || "");
    const format = String(file.format || "").toLowerCase();

    return (
      name.toLowerCase().endsWith(".pdf") &&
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

// ------------------------------
// CLOUDFLARE PDF PROXY
// ------------------------------

function createProxyUrl(originalUrl) {
  const proxy = new URL(PDF_PROXY);
  proxy.searchParams.set("url", originalUrl);

  return proxy.toString();
}

// ------------------------------
// OPEN BOOK IN OPENSHELF READER
// ------------------------------

async function openReader(book) {
  const button = $("#openReaderButton");

  if (button) {
    button.disabled = true;
    button.textContent = "PDF খোঁজা হচ্ছে…";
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
      throw new Error("PDF unavailable");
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

    const readerUrl = isArchive
      ? createProxyUrl(pdfUrl)
      : pdfUrl;

    const sourceUrl = book.archiveId
      ? "https://archive.org/details/" +
        encodeURIComponent(book.archiveId)
      : book.link || "";

    const params = new URLSearchParams({
      mode: "pdf",
      title: book.title || "OpenShelf Reader",
      url: readerUrl,
      source: pdfSource,
      sourceUrl: sourceUrl
    });

    window.location.href =
      "./reader.html?" + params.toString();

  } catch (error) {
    console.warn("PDF unavailable:", error);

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
