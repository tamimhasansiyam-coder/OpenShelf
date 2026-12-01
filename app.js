const $ = (s) => document.querySelector(s);
const results = $("#results");
const statusEl = $("#status");
const dialog = $("#details");
let deferredPrompt = null;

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
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function normalize(source, items) {
  return items.map((x) => ({ ...x, source }));
}

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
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
    read: "https://archive.org/details/" + encodeURIComponent(x.identifier),
    cover: "https://archive.org/services/img/" + encodeURIComponent(x.identifier)
  })));
}

async function searchOpen(q) {
  const data = await json("https://openlibrary.org/search.json?q=" +
    encodeURIComponent(q) + "&limit=20");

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
    read: x.ia?.length
      ? "https://archive.org/details/" + encodeURIComponent(x.ia[0])
      : "https://openlibrary.org" + x.key,
    description: "Open Library catalog record"
  })));
}

async function searchGutenberg(q) {
  const data = await json("https://gutendex.com/books/?search=" + encodeURIComponent(q));

  return normalize("Project Gutenberg", (data.results || []).map((x) => ({
    title: x.title,
    author: (x.authors || []).map((a) => a.name).join(", "),
    year: "",
    id: x.id,
    cover: x.formats?.["image/jpeg"],
    link: "https://www.gutenberg.org/ebooks/" + x.id,
    read: x.formats?.["text/html; charset=utf-8"] ||
      x.formats?.["text/html"] ||
      "https://www.gutenberg.org/ebooks/" + x.id,
    download: x.formats?.["application/epub+zip"],
    description: "Public-domain catalog record"
  })));
}

async function searchGoogle(q) {
  const data = await json("https://www.googleapis.com/books/v1/volumes?q=" +
    encodeURIComponent(q) + "&maxResults=20");

  return normalize("Google Books", (data.items || []).map((x) => ({
    title: x.volumeInfo?.title,
    author: (x.volumeInfo?.authors || []).join(", "),
    year: x.volumeInfo?.publishedDate,
    cover: x.volumeInfo?.imageLinks?.thumbnail,
    link: x.volumeInfo?.infoLink,
    read: x.volumeInfo?.previewLink || x.volumeInfo?.infoLink,
    description: x.volumeInfo?.description,
    access: x.accessInfo?.viewability
  })));
}

function card(book, index) {
  return `<article class="card">
    <div class="cover">${book.cover
      ? `<img loading="lazy" src="${esc(book.cover)}" alt="">`
      : "OPEN"}</div>
    <span class="tag">${esc(book.source)}</span>
    <h3>${esc(book.title || "Untitled")}</h3>
    <p class="author">${esc(book.author || "Author unavailable")}</p>
    <p class="meta">${esc(book.year || "Publication year unknown")}</p>
    <div class="actions">
      <button class="primary" data-open="${index}">View options</button>
      <button data-save="${index}">♡ Save</button>
    </div>
  </article>`;
}

let current = [];

function render(items) {
  current = items;
  results.innerHTML = items.length
    ? items.map(card).join("")
    : '<article class="welcome">No results found. Try another title or author.</article>';

  results.querySelectorAll("[data-open]").forEach((button) => {
    button.onclick = () => show(current[Number(button.dataset.open)]);
  });

  results.querySelectorAll("[data-save]").forEach((button) => {
    button.onclick = () => save(current[Number(button.dataset.save)]);
  });
}

/*
 * Internet Archive PDF handling:
 * - Ask Archive.org for item metadata.
 * - Never use restricted/borrow-only items in PDF.js.
 * - Only offer a PDF when Archive.org exposes a non-private PDF file.
 * - The PDF must also be readable cross-origin by the browser (CORS).
 */
async function findPublicArchivePdf(identifier) {
  if (!identifier) return null;

  const metadata = await json(
    "https://archive.org/metadata/" + encodeURIComponent(identifier)
  );

  const meta = metadata.metadata || {};
  const restricted = meta["access-restricted-item"] ||
    meta["access-restricted-item-expires"] ||
    meta["is_dark"] === "true" ||
    meta["loans__status"] === "UNAVAILABLE";

  if (restricted) {
    throw new Error("এই বইটি Internet Archive-এর ধার/প্রবেশাধিকার নিয়মের অধীনে আছে।");
  }

  const files = metadata.files || [];
  const pdf = files.find((file) => {
    const name = String(file.name || "");
    const format = String(file.format || "").toLowerCase();
    const isPdf = /\.pdf$/i.test(name) || format.includes("pdf");
    const isPrivate = file.private === "true" || file.private === true;
    const isEncrypted = /encrypted|protected/i.test(format + " " + name);
    return isPdf && !isPrivate && !isEncrypted;
  });

  if (!pdf) return null;

  const fileName = String(pdf.name || "");
  const pdfUrl = "https://archive.org/download/" +
    encodeURIComponent(identifier) + "/" +
    fileName.split("/").map(encodeURIComponent).join("/");

  return { url: pdfUrl, fileName };
}

function openInternalPdf(url, title, source, sourceUrl) {
  const params = new URLSearchParams({
    url,
    title: title || "OpenShelf Reader",
    source: source || "",
    sourceUrl: sourceUrl || ""
  });
  window.location.href = "./reader.html?" + params.toString();
}

async function readBook(book) {
  if (book.source === "Internet Archive") {
    const identifier = book.id;
    if (!identifier) {
      alert("এই বইটির Archive ID পাওয়া যায়নি।");
      return;
    }

    const button = $("#openPdfButton");
    if (button) {
      button.disabled = true;
      button.textContent = "PDF খোঁজা হচ্ছে…";
    }

    try {
      const pdf = await findPublicArchivePdf(identifier);
      if (!pdf) {
        alert(
          "এই বইটির জন্য সরাসরি, উন্মুক্ত PDF পাওয়া যায়নি। " +
          "এটি BookReader, ধার নেওয়া, অথবা অন্য প্রবেশাধিকার নিয়মের অধীনে থাকতে পারে। " +
          "Source record খুলে বৈধভাবে পড়ুন।"
        );
        return;
      }

      openInternalPdf(pdf.url, book.title, book.source, book.link);
    } catch (error) {
      alert(error.message || "PDF খোলা যায়নি। Source record দেখুন।");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Open in OpenShelf Reader";
      }
    }
    return;
  }

  alert(
    "এই উৎসটি সরাসরি PDF ফাইল দেয় না। OpenShelf-এর PDF Reader-এ কেবল " +
    "উন্মুক্ত PDF ফাইল খোলা যায়। বইটির অনুমোদিত online reader/preview দেখতে Source record খুলুন।"
  );
}

function show(book) {
  const body = $("#detailBody");
  body.innerHTML = `
    ${book.cover ? `<img class="detailcover" src="${esc(book.cover)}" alt="">` : ""}
    <span class="tag">${esc(book.source)}</span>
    <h2>${esc(book.title)}</h2>
    <p>${esc(book.author || "Author unavailable")} · ${esc(book.year || "")}</p>
    <p>${esc((book.description || "No description available.").slice(0, 700))}</p>
    <div style="clear:both"></div>
    <div class="note">OpenShelf-এর Reader-এ শুধু উৎস থেকে সরাসরি উন্মুক্ত PDF ফাইল খোলা হবে।
    ধার/DRM/প্রবেশাধিকার সীমাবদ্ধতা বাইপাস করা হয় না।</div>
    <div class="actions">
      <button class="primary" id="openPdfButton">Open in OpenShelf Reader</button>
      <a target="_blank" rel="noopener" href="${esc(book.link)}">Source record ↗</a>
      ${book.download ? `<a target="_blank" rel="noopener" href="${esc(book.download)}">Eligible EPUB ↗</a>` : ""}
    </div>`;

  $("#openPdfButton").onclick = () => readBook(book);
  dialog.showModal();
}

$("#closeDialog").onclick = () => dialog.close();

async function runSearch(q) {
  $("#resultsTitle").textContent = "Search results";
  statusEl.textContent = "Searching connected catalogs…";
  results.innerHTML = '<article class="welcome">Searching…</article>';

  const tasks = [
    searchArchive(q),
    searchOpen(q),
    searchGutenberg(q),
    searchGoogle(q)
  ];

  const settled = await Promise.allSettled(tasks);
  let all = [];
  let failed = 0;

  settled.forEach((result) => {
    if (result.status === "fulfilled") all.push(...result.value);
    else failed++;
  });

  const seen = new Set();
  all = all.filter((book) => {
    const key = (book.title || "").toLowerCase() + "|" +
      (book.author || "").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  render(all);
  statusEl.textContent =
    `${all.length} results · ${4 - failed}/4 catalogs responded` +
    (failed ? " · Some sources unavailable" : "");

  if (!all.length && failed) {
    statusEl.textContent =
      "Sources could not be reached. Check your connection and try again.";
  }
}

$("#searchForm").onsubmit = (event) => {
  event.preventDefault();
  const query = $("#query").value.trim();
  if (query) runSearch(query);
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
    const request = indexedDB.open("openshelf", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("saved", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadShelf() {
  try {
    const db = await openDB();
    const tx = db.transaction("saved", "readonly");
    const request = tx.objectStore("saved").getAll();

    request.onsuccess = () => {
      $("#shelf").innerHTML = request.result.length
        ? request.result.map((item) =>
          `<a class="shelfitem" target="_blank" rel="noopener"
          href="${esc(item.link)}">${esc(item.title)} · ${esc(item.source)}</a>`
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
