
const $ = (s) => document.querySelector(s);
const results = $("#results");
const statusEl = $("#status");
const dialog = $("#details");

const PDF_PROXY =
  "https://openshelf-pdf-proxydfa.tamimhasansiyam.workers.dev/";

let deferredPrompt = null;
let current = [];
let searchSequence = 0;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("#installBtn").hidden = false;
});

$("#installBtn").onclick = async () => {
  if (deferredPrompt) {
    await deferredPrompt.prompt();
    deferredPrompt = null;
  }
};

const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;",
  '"': "&quot;", "'": "&#39;"
}[c]));

function normalize(source, items) {
  return items.map((x) => ({ ...x, source }));
}

async function json(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchArchive(q) {
  const url = "https://archive.org/advancedsearch.php?q=" +
    encodeURIComponent("(" + q + ") AND mediatype:(texts)") +
    "&fl[]=identifier,title,creator,year,description&rows=20&page=1&output=json";

  const data = await json(url);

  return normalize("Internet Archive", (data.response?.docs || []).map((x) => ({
    title: x.title,
    author: Array.isArray(x.creator) ? x.creator.join(", ") : x.creator,
    year: x.year,
    id: x.identifier,
    description: x.description,
    link: "https://archive.org/details/" + encodeURIComponent(x.identifier),
    archiveId: x.identifier,
    cover: "https://archive.org/services/img/" + encodeURIComponent(x.identifier)
  })));
}

async function searchOpen(q) {
  const data = await json(
    "https://openlibrary.org/search.json?q=" +
    encodeURIComponent(q) + "&limit=20"
  );

  return normalize("Open Library", (data.docs || []).map((x) => ({
    title: x.title,
    author: (x.author_name || []).slice(0, 2).join(", "),
    year: x.first_publish_year,
    id: x.key,
    archiveId: x.ia?.[0] || "",
    cover: x.cover_i
      ? "https://covers.openlibrary.org/b/id/" + x.cover_i + "-M.jpg"
      : null,
    link: "https://openlibrary.org" + x.key,
    description: "Open Library catalog record"
  })));
}

async function searchGutenberg(q) {
  const data = await json(
    "https://gutendex.com/books/?search=" + encodeURIComponent(q)
  );

  return normalize("Project Gutenberg", (data.results || []).map((x) => ({
    title: x.title,
    author: (x.authors || []).map((a) => a.name).join(", "),
    year: "",
    id: x.id,
    cover: x.formats?.["image/jpeg"],
    link: "https://www.gutenberg.org/ebooks/" + x.id,
    pdfUrl: x.formats?.["application/pdf"] || "",
    webReader: x.formats?.["text/html; charset=utf-8"] ||
      x.formats?.["text/html"] || "",
    download: x.formats?.["application/epub+zip"] || "",
    description: "Public-domain catalog record"
  })));
}

async function searchGoogle(q) {
  const data = await json(
    "https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(q) + "&maxResults=20"
  );

  return normalize("Google Books", (data.items || []).map((x) => ({
    title: x.volumeInfo?.title,
    author: (x.volumeInfo?.authors || []).join(", "),
    year: x.volumeInfo?.publishedDate,
    id: x.id,
    cover: x.volumeInfo?.imageLinks?.thumbnail,
    link: x.volumeInfo?.infoLink,
    googleId: x.id,
    description: x.volumeInfo?.description,
    access: x.accessInfo?.viewability
  })));
}

function card(book, index) {
  return `<article class="card">
    <button class="cover cover-button" type="button"
      data-open="${index}" aria-label="Open ${esc(book.title)}">
      ${book.cover
        ? `<img loading="lazy" src="${esc(book.cover)}" alt="">`
        : "OPEN"}
    </button>
    <h3>${esc(book.title || "Untitled")}</h3>
    <p class="author">${esc(book.author || "Author unavailable")}</p>
    <p class="meta">${esc(book.year || "Publication year unknown")}</p>
    <div class="actions">
      <button class="primary" type="button" data-open="${index}">View options</button>
      <button type="button" data-save="${index}">♡ Save</button>
    </div>
  </article>`;
}

function render(items) {
  current = items;

  results.innerHTML = items.length
    ? items.map(card).join("")
    : '<article class="welcome">No results found.</article>';

  results.querySelectorAll("[data-open]").forEach((b) => {
    b.onclick = () => show(current[Number(b.dataset.open)]);
  });

  results.querySelectorAll("[data-save]").forEach((b) => {
    b.onclick = () => save(current[Number(b.dataset.save)]);
  });
}

async function findArchivePdf(identifier) {
  if (!/^[a-zA-Z0-9._-]+$/.test(identifier)) {
    throw new Error("Invalid archive identifier");
  }

  const data = await json(
    "https://archive.org/metadata/" + encodeURIComponent(identifier),
    20000
  );

  const metadata = data.metadata || {};

  const restricted =
    metadata["access-restricted-item"] ||
    metadata.is_dark === "true" ||
    (Array.isArray(metadata.collection) &&
      metadata.collection.includes("inlibrary"));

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

  return "https://archive.org/download/" +
    encodeURIComponent(identifier) + "/" +
    encodeURIComponent(pdf.name);
}

function createProxyUrl(originalUrl) {
  const proxy = new URL(PDF_PROXY);
  proxy.searchParams.set("url", originalUrl);
  return proxy.toString();
}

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

    const isArchive =
      parsed.hostname === "archive.org" ||
      parsed.hostname.endsWith(".archive.org");

    const isGutenberg =
      parsed.hostname === "gutenberg.org" ||
      parsed.hostname.endsWith(".gutenberg.org") ||
      parsed.hostname === "www.gutenberg.org";

    if (!isArchive && !isGutenberg) {
      throw new Error("Unsupported PDF host");
    }

    // Internet Archive PDFs go through our Cloudflare Worker.
    // Gutenberg PDFs use their original public PDF URL.
    const readerUrl = isArchive
      ? createProxyUrl(pdfUrl)
      : pdfUrl;

    const params = new URLSearchParams({
      mode: "pdf",
      title: book.title || "OpenShelf Reader",
      url: readerUrl,
      source: pdfSource,
      sourceUrl: book.link || ""
    });

    window.location.href = "./reader.html?" + params.toString();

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

function show(book) {
  $("#detailBody").innerHTML = `
    ${book.cover
      ? `<img class="detailcover" src="${esc(book.cover)}" alt="">`
      : ""}
    <h2>${esc(book.title)}</h2>
    <p>${esc(book.author || "Author unavailable")} · ${esc(book.year || "")}</p>
    <p>${esc((book.description || "No description available.").slice(0, 700))}</p>
    <div style="clear:both"></div>
    <div class="note">
      OpenShelf-এর নিজস্ব PDF Reader-এ বই খোলার চেষ্টা করা হবে।
      DRM বা ধার নেওয়ার সীমাবদ্ধতা বাইপাস করা হয় না।
    </div>
    <div class="actions">
      <button class="primary" id="openReaderButton" type="button">
        Read in OpenShelf
      </button>
      <a target="_blank" rel="noopener" href="${esc(book.link || "#")}">
        Source record ↗
      </a>
      ${book.download
        ? `<a target="_blank" rel="noopener" href="${esc(book.download)}">
            EPUB source ↗
          </a>`
        : ""}
    </div>`;

  $("#openReaderButton").onclick = () => openReader(book);
  dialog.showModal();
}

$("#closeDialog").onclick = () => dialog.close();

async function runSearch(q) {
  const thisSearch = ++searchSequence;

  $("#resultsTitle").textContent = "Search results";
  statusEl.textContent = "Searching…";
  results.innerHTML = '<article class="welcome">Searching…</article>';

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

  const jobs = providers.map(async ([name, fn]) => {
    try {
      const items = await fn(q);

      if (thisSearch !== searchSequence) return;

      for (const book of items) {
        const key = (book.title || "").toLowerCase() +
          "|" + (book.author || "").toLowerCase();

        if (!seen.has(key)) {
          seen.add(key);
          all.push(book);
        }
      }
    } catch (error) {
      if (thisSearch === searchSequence) failed++;
      console.warn(name + " search failed:", error);
    } finally {
      if (thisSearch === searchSequence) {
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
