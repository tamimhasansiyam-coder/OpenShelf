(() => {
  const params = new URLSearchParams(location.search);
  const title = params.get("title") || "OpenShelf Reader";
  const source = params.get("source") || "";
  const sourceUrl = params.get("sourceUrl") || "";
  const mode = params.get("mode") || "";
  const id = params.get("id") || "";
  const url = params.get("url") || "";
  const status = document.getElementById("readerStatus");
  const frame = document.getElementById("readerFrame");
  const fallback = document.getElementById("readerFallback");
  const sourceLink = document.getElementById("sourceLink");
  const fallbackLink = document.getElementById("fallbackLink");

  document.title = title + " — OpenShelf Reader";
  document.getElementById("bookTitle").textContent = title;
  document.getElementById("bookSource").textContent = source;
  if (sourceUrl && /^https:\/\//i.test(sourceUrl)) {
    sourceLink.href = sourceUrl;
    fallbackLink.href = sourceUrl;
  } else {
    sourceLink.hidden = true;
    fallbackLink.hidden = true;
  }

  function showFallback(message) {
    status.textContent = message;
    frame.hidden = true;
    fallback.hidden = false;
  }

  let embedUrl = "";
  if ((mode === "archive") && /^[a-zA-Z0-9._-]+$/.test(id)) {
    embedUrl = "https://archive.org/embed/" + encodeURIComponent(id);
    status.textContent = "Internet Archive BookReader লোড হচ্ছে…";
  } else if (mode === "google" && /^[a-zA-Z0-9_-]+$/.test(id)) {
    embedUrl = "https://books.google.com/books?id=" + encodeURIComponent(id) + "&printsec=frontcover&output=embed";
    status.textContent = "Google Books Preview লোড হচ্ছে…";
  } else if (mode === "web" && url) {
    try {
      const parsed = new URL(url);
      const allowed = ["www.gutenberg.org", "gutenberg.org", "aleph.gutenberg.org"];
      if (parsed.protocol !== "https:" || !allowed.includes(parsed.hostname)) throw new Error("Unsupported host");
      embedUrl = parsed.href;
      status.textContent = "Project Gutenberg Reader লোড হচ্ছে…";
    } catch (_) {
      showFallback("নিরাপত্তার কারণে এই Reader URL খোলা হয়নি।");
      return;
    }
  } else {
    showFallback("এই বইটির জন্য সমর্থিত embedded reader পাওয়া যায়নি।");
    return;
  }

  const iframe = document.createElement("iframe");
  iframe.src = embedUrl;
  iframe.title = title + " reader";
  iframe.allow = "fullscreen";
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.addEventListener("load", () => {
    status.textContent = "Reader লোড হয়েছে। বইটি পড়তে নিচের অংশ ব্যবহার করো।";
  });
  frame.appendChild(iframe);
  iframe.addEventListener("error", () => showFallback("উৎসের Reader লোড করা যায়নি।"));
  window.setTimeout(() => {
    if (!iframe.contentWindow) showFallback("Reader লোড করা যায়নি।");
  }, 12000);
})();