
"use strict";

/* =========================================
   OPENSHELF
   Main Application
========================================= */

const $ = selector => document.querySelector(selector);

const results = $("#results");
const statusEl = $("#status");
const dialog = $("#details");

let current = [];
let deferredPrompt = null;

/* =========================================
   PWA INSTALL
========================================= */

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredPrompt = event;

  const installBtn = $("#installBtn");

  if (installBtn) {
    installBtn.hidden = false;
  }
});

const installBtn = $("#installBtn");

if (installBtn) {
  installBtn.onclick = async () => {
    if (!deferredPrompt) return;

    deferredPrompt.prompt();
    await deferredPrompt.userChoice;

    deferredPrompt = null;
    installBtn.hidden = true;
  };
}

/* =========================================
   HELPERS
========================================= */

const esc = value =>
  String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);

function normalize(source, items) {
  return items.map(item => ({
    ...item,
    source
  }));
}

async function json(url) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    return await response.json();

  } finally {
    clearTimeout(timeout);
  }
}

/* =========================================
   INTERNET ARCHIVE
========================================= */

async function searchArchive(query) {
  const searchQuery =
    "(" + query + ") AND mediatype:(texts)";

  const url =
    "https://archive.org/advancedsearch.php?q=" +
    encodeURIComponent(searchQuery) +
    "&fl[]=identifier,title,creator,year,description" +
    "&rows=20&page=1&output=json";

  const data = await json(url);

  const items = (data.response?.docs || []).map(book => {
    const id = book.identifier;

    return {
      title: book.title,
      author: Array.isArray(book.creator)
        ? book.creator.join(", ")
        : book.creator,

      year: book.year,
      id,
      description: Array.isArray(book.description)
        ? book.description.join(" ")
        : book.description,

      cover: id
        ? "https://archive.org/services/img/" + encodeURIComponent(id)
        : null,

      link: "https://archive.org/details/" + encodeURIComponent(id),
      read: "https://archive.org/details/" + encodeURIComponent(id)
    };
  });

  return normalize("Internet Archive", items);
}

/* =========================================
   OPEN LIBRARY
========================================= */

async function searchOpen(query) {
  const url =
    "https://openlibrary.org/search.json?q=" +
    encodeURIComponent(query) +
    "&limit=20";

  const data = await json(url);

  const items = (data.docs || []).map(book => {
    const key = book.key || "";

    return {
      title: book.title,

      author: (book.author_name || [])
        .slice(0, 2)
        .join(", "),

      year: book.first_publish_year,
      id: key,

      cover: book.cover_i
        ? "https://covers.openlibrary.org/b/id/" +
          book.cover_i + "-M.jpg"
        : null,

      link: "https://openlibrary.org" + key,

      read: book.ia?.length
        ? "https://archive.org/details/" + encodeURIComponent(book.ia[0])
        : "https://openlibrary.org" + key,

      description: "Open Library catalog record"
    };
  });

  return normalize("Open Library", items);
}

/* =========================================
   PROJECT GUTENBERG
========================================= */

async function searchGutenberg(query) {
  const url =
    "https://gutendex.com/books/?search=" +
    encodeURIComponent(query);

  const data = await json(url);

  const items = (data.results || []).map(book => {
    const formats = book.formats || {};

    return {
      title: book.title,

      author: (book.authors || [])
        .map(author => author.name)
        .join(", "),

      year: "",
      id: book.id,

      cover: formats["image/jpeg"] || null,

      link:
        "https://www.gutenberg.org/ebooks/" +
        book.id,

      read:
        formats["text/html; charset=utf-8"] ||
        formats["text/html"] ||
        "https://www.gutenberg.org/ebooks/" + book.id,

      download:
        formats["application/epub+zip"] || null,

      description: "Project Gutenberg catalog record"
    };
  });

  return normalize("Project Gutenberg", items);
}

/* =========================================
   GOOGLE BOOKS
========================================= */

async function searchGoogle(query) {
  const url =
    "https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(query) +
    "&maxResults=20";

  const data = await json(url);

  const items = (data.items || []).map(book => {
    const info = book.volumeInfo || {};
    const access = book.accessInfo || {};

    return {
      title: info.title,

      author: (info.authors || [])
        .join(", "),

      year: info.publishedDate || "",

      id: book.id,

      cover:
        info.imageLinks?.thumbnail?.replace(
          "http://",
          "https://"
        ) || null,

      link:
        info.infoLink ||
        "https://books.google.com/",

      read:
        info.previewLink ||
        info.infoLink ||
        "https://books.google.com/",

      description: info.description || "",

      access: access.viewability || "unknown"
    };
  });

  return normalize("Google Books", items);
}

/* =========================================
   BOOK CARD
========================================= */

function card(book, index) {
  return `
    <article class="card">

      <div class="cover">
        ${
          book.cover
            ? `<img
                loading="lazy"
                src="${esc(book.cover)}"
                alt="${esc(book.title)}"
                onerror="this.style.display='none'"
              >`
            : "OPEN"
        }
      </div>

      <span class="tag">
        ${esc(book.source)}
      </span>

      <h3>
        ${esc(book.title || "Untitled")}
      </h3>

      <p class="author">
        ${esc(book.author || "Author unavailable")}
      </p>

      <p class="meta">
        ${esc(book.year || "Publication year unknown")}
      </p>

      <div class="actions">

        <button
          class="primary"
          data-open="${index}"
          type="button"
        >
          View options
        </button>

        <button
          data-save="${index}"
          type="button"
        >
          ♡ Save
        </button>

      </div>

    </article>
  `;
}

/* =========================================
   RENDER RESULTS
========================================= */

function render(items) {
  current = items;

  if (!results) return;

  results.innerHTML = items.length
    ? items.map(card).join("")
    : `
      <article class="welcome">
        No results found.
        Try another title or author.
      </article>
    `;

  results.querySelectorAll("[data-open]")
    .forEach(button => {
      button.onclick = () => {
        const book = current[
          Number(button.dataset.open)
        ];

        if (book) show(book);
      };
    });

  results.querySelectorAll("[data-save]")
    .forEach(button => {
      button.onclick = () => {
        const book = current[
          Number(button.dataset.save)
        ];

        if (book) {
          save(book);
        }
      };
    });
}

/* =========================================
   BOOK DETAILS
========================================= */

function show(book) {
  const detailBody = $("#detailBody");

  if (!detailBody || !dialog) return;

  detailBody.innerHTML = `

    ${
      book.cover
        ? `<img
            class="detailcover"
            src="${esc(book.cover)}"
            alt="${esc(book.title)}"
          >`
        : ""
    }

    <span class="tag">
      ${esc(book.source)}
    </span>

    <h2>
      ${esc(book.title)}
    </h2>

    <p>
      ${esc(book.author || "Author unavailable")}
      ·
      ${esc(book.year || "")}
    </p>

    <p>
      ${esc(
        (book.description || "No description available.")
          .slice(0, 700)
      )}
    </p>

    <div style="clear:both"></div>

    <div class="note">
      Access depends on the source's rights and lending
      rules. This app does not bypass DRM or borrowing
      restrictions.
    </div>

    <div class="actions">

      <a
        class="primary"
        target="_blank"
        rel="noopener noreferrer"
        href="${esc(book.read || book.link)}"
      >
        Read / Preview ↗
      </a>

      <a
        target="_blank"
        rel="noopener noreferrer"
        href="${esc(book.link)}"
      >
        Source record ↗
      </a>

      ${
        book.download
          ? `<a
              href="${esc(book.download)}"
              target="_blank"
              rel="noopener noreferrer"
            >
              Eligible EPUB ↗
            </a>`
          : ""
      }

    </div>
  `;

  dialog.showModal();
}

const closeDialog = $("#closeDialog");

if (closeDialog && dialog) {
  closeDialog.onclick = () => dialog.close();
}

/* =========================================
   SEARCH ENGINE
========================================= */

async function runSearch(query) {
  if (!results || !statusEl) return;

  $("#resultsTitle").textContent = "Search results";

  statusEl.textContent =
    "Searching connected catalogs…";

  results.innerHTML = `
    <article class="welcome">
      Searching connected libraries…
    </article>
  `;

  const sources = [
    {
      name: "Internet Archive",
      search: searchArchive
    },
    {
      name: "Open Library",
      search: searchOpen
    },
    {
      name: "Project Gutenberg",
      search: searchGutenberg
    },
    {
      name: "Google Books",
      search: searchGoogle
    }
  ];

  const settled = await Promise.allSettled(
    sources.map(source => source.search(query))
  );

  let all = [];
  let failed = [];

  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      all.push(...result.value);
    } else {
      failed.push(sources[index].name);
      console.error(
        sources[index].name,
        result.reason
      );
    }
  });

  /* Remove duplicate books */

  const seen = new Set();

  all = all.filter(book => {
    const key =
      (book.title || "").toLowerCase().trim() +
      "|" +
      (book.author || "").toLowerCase().trim();

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });

  /* Sort results */

  all.sort((a, b) => {
    return (a.title || "").localeCompare(
      b.title || ""
    );
  });

  render(all);

  const successful = sources.length - failed.length;

  if (all.length) {
    statusEl.textContent =
      `${all.length} results · ` +
      `${successful}/4 catalogs responded` +
      (
        failed.length
          ? " · Some sources unavailable"
          : ""
      );

  } else if (failed.length === sources.length) {
    statusEl.textContent =
      "All catalogs failed. Check your internet connection and try again.";

  } else {
    statusEl.textContent =
      "No results found. Try another title or author.";
  }
}

/* =========================================
   SEARCH FORM
========================================= */

const searchForm = $("#searchForm");

if (searchForm) {
  searchForm.onsubmit = event => {
    event.preventDefault();

    const query = $("#query")?.value.trim();

    if (!query) {
      statusEl.textContent =
        "Please enter a book title or author name.";

      return;
    }

    runSearch(query).catch(error => {
      console.error("Search error:", error);

      statusEl.textContent =
        "Something went wrong. Please try again.";
    });
  };
}

/* =========================================
   INDEXEDDB
========================================= */

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("openshelf", 1);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains("saved")) {
        database.createObjectStore("saved", {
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

/* =========================================
   SAVE BOOK
========================================= */

async function save(book) {
  try {
    const database = await openDB();

    const transaction = database.transaction(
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
      database.close();
      loadShelf();
    };

    transaction.onerror = () => {
      database.close();

      console.error(
        "Could not save book:",
        transaction.error
      );
    };

  } catch (error) {
    console.error("Bookmark error:", error);
  }
}

/* =========================================
   LOAD BOOKSHELF
========================================= */

async function loadShelf() {
  try {
    const database = await openDB();

    const transaction = database.transaction(
      "saved",
      "readonly"
    );

    const request = transaction
      .objectStore("saved")
      .getAll();

    request.onsuccess = () => {
      const shelf = $("#shelf");

      if (!shelf) {
        database.close();
        return;
      }

      shelf.innerHTML = request.result.length
        ? request.result.map(book => `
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
        : `
          <p class="muted">
            No saved books yet.
          </p>
        `;

      database.close();
    };

    request.onerror = () => {
      database.close();
    };

  } catch (error) {
    console.error("Bookshelf error:", error);
  }
}

/* =========================================
   SERVICE WORKER
========================================= */

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch(error => {
        console.error(
          "Service Worker registration failed:",
          error
        );
      });
  });
}

/* =========================================
   INITIALIZE
========================================= */

loadShelf();

console.log("OpenShelf initialized successfully.");
