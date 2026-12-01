
(() => {
  const params = new URLSearchParams(location.search);

  const title = params.get("title") || "OpenShelf Reader";
  const sourceUrl = params.get("sourceUrl") || "";
  const mode = params.get("mode") || "";
  const id = params.get("id") || "";
  const url = params.get("url") || "";

  const status = document.getElementById("readerStatus");
  const frame = document.getElementById("readerFrame");
  const fallback = document.getElementById("readerFallback");
  const sourceLink = document.getElementById("sourceLink");
  const fallbackLink = document.getElementById("fallbackLink");
  const bookTitle = document.getElementById("bookTitle");
  const bookSource = document.getElementById("bookSource");

  document.title = title + " — OpenShelf";
  if (bookTitle) bookTitle.textContent = title;

  // Hide provider branding from the reader interface
  if (bookSource) {
    bookSource.textContent = "";
    bookSource.hidden = true;
  }

  // Keep a neutral source-details link for transparency
  if (sourceUrl && /^https:\/\//i.test(sourceUrl)) {
    if (sourceLink) {
      sourceLink.href = sourceUrl;
      sourceLink.textContent = "বইয়ের মূল তথ্য";
      sourceLink.hidden = false;
    }
    if (fallbackLink) {
      fallbackLink.href = sourceUrl;
      fallbackLink.textContent = "বইয়ের মূল তথ্য দেখুন";
    }
  } else {
    if (sourceLink) sourceLink.hidden = true;
    if (fallbackLink) fallbackLink.hidden = true;
  }

  function showFallback(message) {
    if (status) status.textContent = message;
    if (frame) frame.hidden = true;
    if (fallback) fallback.hidden = false;
  }

  function showLoading(message) {
    if (status) status.textContent = message;
    if (fallback) fallback.hidden = true;
    if (frame) {
      frame.hidden = false;
      frame.replaceChildren();
    }
  }

  let embedUrl = "";
  let loadingMessage = "বই প্রস্তুত করা হচ্ছে…";

  if (mode === "archive" && /^[a-zA-Z0-9._-]+$/.test(id)) {
    // Official Internet Archive BookReader stream embed
    embedUrl =
      "https://archive.org/stream/" +
      encodeURIComponent(id) +
      "?ui=embed";

    loadingMessage = "বইয়ের পৃষ্ঠা প্রস্তুত হচ্ছে…";

  } else if (mode === "google" && /^[a-zA-Z0-9_-]+$/.test(id)) {
    embedUrl =
      "https://books.google.com/books?id=" +
      encodeURIComponent(id) +
      "&printsec=frontcover&output=embed";

    loadingMessage = "বইয়ের Preview প্রস্তুত হচ্ছে…";

  } else if (mode === "web" && url) {
    try {
      const parsed = new URL(url);
      const allowed = [
        "www.gutenberg.org",
        "gutenberg.org",
        "aleph.gutenberg.org"
      ];

      if (
        parsed.protocol !== "https:" ||
        !allowed.includes(parsed.hostname)
      ) {
        throw new Error("Unsupported URL");
      }

      embedUrl = parsed.href;
      loadingMessage = "বই প্রস্তুত হচ্ছে…";

    } catch (_) {
      showFallback("এই বইটি নিরাপদভাবে প্রদর্শন করা যাচ্ছে না।");
      return;
    }

  } else {
    showFallback("এই বইটির জন্য অনলাইন Reader পাওয়া যায়নি।");
    return;
  }

  if (!frame) {
    showFallback("Reader চালু করা যায়নি।");
    return;
  }

  showLoading(loadingMessage);

  const iframe = document.createElement("iframe");

  iframe.src = embedUrl;
  iframe.title = title + " — OpenShelf Reader";
  iframe.allow = "fullscreen";
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.loading = "eager";

  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.minHeight = "65vh";
  iframe.style.border = "0";
  iframe.style.display = "block";

  let loaded = false;

  iframe.addEventListener("load", () => {
    loaded = true;

    // A load event does not guarantee that the provider
    // successfully displayed the actual book.
    if (status) {
      status.textContent = "বই প্রদর্শনের চেষ্টা চলছে…";
    }
  });

  frame.appendChild(iframe);

  window.setTimeout(() => {
    if (!loaded) {
      showFallback(
        "বইটি এখন লোড হচ্ছে না। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করো।"
      );
    }
  }, 20000);

})();
