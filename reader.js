
(() => {
  const params = new URLSearchParams(location.search);
  const title = params.get("title") || "OpenShelf Reader";
  const source = params.get("source") || "Unknown";
  const sourceUrl = params.get("sourceUrl") || "";
  const mode = params.get("mode") || "";
  const url = params.get("url") || "";
  const $ = (id) => document.getElementById(id);

  const status = $("readerStatus");
  const frame = $("readerFrame");
  const fallback = $("readerFallback");
  const toolbar = $("pdfToolbar");
  const attribution = $("readerAttribution");

  let pdf = null;
  let page = 1;
  let zoom = 1;
  let rendering = false;
  let renderAgain = false;
  let loadingTask = null;

  document.title = title + " — OpenShelf";
  const titleEl = $("bookTitle");
  if (titleEl) titleEl.textContent = title;

  const bookSourceEl = $("bookSource");
  if (bookSourceEl) bookSourceEl.textContent = source;

  const sourceNameEl = $("sourceName");
  if (sourceNameEl) sourceNameEl.textContent = source;

  function setSafeSourceLink(element) {
    if (!element) return;
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.protocol === "https:") {
        element.href = parsed.href;
        element.hidden = false;
        return;
      }
    } catch (_) {}
    element.hidden = true;
    element.removeAttribute("href");
  }

  setSafeSourceLink($("sourceLink"));
  setSafeSourceLink($("fallbackLink"));

  function showFallback(message) {
    if (status) status.textContent = "Reader চালু করা যায়নি";
    const messageEl = $("fallbackMessage");
    if (messageEl) messageEl.textContent = message;
    if (toolbar) toolbar.hidden = true;
    if (attribution) attribution.hidden = true;
    if (frame) frame.hidden = true;
    if (fallback) fallback.hidden = false;
  }

  function saveProgress() {
    if (!url) return;
    try {
      localStorage.setItem("openshelf-progress:" + url, String(page));
    } catch (_) {}
  }

  function loadProgress() {
    if (!url) return 1;
    try {
      const saved = Number(localStorage.getItem("openshelf-progress:" + url));
      return Number.isInteger(saved) && saved > 0 ? saved : 1;
    } catch (_) {
      return 1;
    }
  }

  function updateControls() {
    if (!pdf) return;
    const pageInfo = $("pageInfo");
    const zoomLabel = $("zoomLabel");
    const prev = $("prevPage");
    const next = $("nextPage");
    if (pageInfo) pageInfo.textContent = page + " / " + pdf.numPages;
    if (zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + "%";
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= pdf.numPages;
  }

  function showPageError(message) {
    if (!frame) return;
    frame.hidden = false;
    frame.replaceChildren();
    const panel = document.createElement("div");
    panel.className = "page-error";
    const text = document.createElement("p");
    text.textContent = message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "এই পৃষ্ঠা আবার চেষ্টা করুন";
    retry.addEventListener("click", renderPage);
    panel.append(text, retry);
    frame.appendChild(panel);
  }

  async function renderPage() {
    if (!pdf || !frame) return;
    if (rendering) {
      renderAgain = true;
      return;
    }

    rendering = true;
    const requestedPage = page;

    try {
      const pdfPage = await pdf.getPage(requestedPage);
      const containerWidth = Math.max(frame.clientWidth - 36, 280);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const fitScale = Math.min(containerWidth / baseViewport.width, 1.5);
      const viewport = pdfPage.getViewport({ scale: fitScale * zoom });
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");

      if (!context) throw new Error("Canvas is unavailable");

      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = viewport.width + "px";
      canvas.style.height = viewport.height + "px";

      const viewer = document.createElement("div");
      viewer.id = "pdfViewer";
      viewer.appendChild(canvas);
      frame.replaceChildren(viewer);

      await pdfPage.render({
        canvasContext: context,
        viewport,
        transform: outputScale !== 1
          ? [outputScale, 0, 0, outputScale, 0, 0]
          : null
      }).promise;

      if (requestedPage !== page) return;
      updateControls();
      saveProgress();
      if (status) status.textContent = "PDF প্রস্তুত · পড়া চালিয়ে যাও";
    } catch (error) {
      console.error("PDF page render error:", error);
      showPageError("এই পৃষ্ঠাটি দেখানো যায়নি। অন্য পৃষ্ঠা পড়া চালিয়ে যেতে পারো, অথবা এই পৃষ্ঠাটি আবার চেষ্টা করো।");
    } finally {
      rendering = false;
      if (renderAgain) {
        renderAgain = false;
        renderPage();
      }
    }
  }

  function isAllowedPdfUrl(parsed) {
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    const isArchive = host === "archive.org" || host.endsWith(".archive.org");
    const isGutenberg = host === "gutenberg.org" || host.endsWith(".gutenberg.org");
    const isOurProxy =
      host === "openshelf-pdf-proxydfa.tamimhasansiyam.workers.dev" &&
      parsed.pathname === "/";

    if (isArchive || isGutenberg) return true;
    if (!isOurProxy) return false;

    const original = parsed.searchParams.get("url");
    if (!original) return false;
    try {
      const originalUrl = new URL(original);
      const originalHost = originalUrl.hostname.toLowerCase();
      return (
        originalUrl.protocol === "https:" &&
        (originalHost === "archive.org" || originalHost.endsWith(".archive.org")) &&
        originalUrl.pathname.toLowerCase().endsWith(".pdf")
      );
    } catch (_) {
      return false;
    }
  }

  function updateLoadingProgress(progress) {
    if (!status) return;
    const loaded = Number(progress?.loaded);
    const total = Number(progress?.total);
    if (Number.isFinite(loaded) && Number.isFinite(total) && total > 0) {
      const percent = Math.min(100, Math.round((loaded / total) * 100));
      status.textContent = "PDF লোড হচ্ছে… " + percent + "%";
    } else if (Number.isFinite(loaded) && loaded > 0) {
      status.textContent = "PDF লোড হচ্ছে… " + Math.round(loaded / 1048576) + " MB";
    }
  }

  async function startPdf() {
    if (mode !== "pdf" || !url) {
      showFallback("এই বইটির সরাসরি PDF লিংক পাওয়া যায়নি।");
      return;
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      showFallback("PDF লিংকটি সঠিক নয়।");
      return;
    }

    if (!isAllowedPdfUrl(parsed)) {
      showFallback("নিরাপত্তার কারণে এই PDF লিংকটি খোলা হয়নি।");
      return;
    }

    if (!window.pdfjsLib) {
      showFallback("PDF Reader ইঞ্জিন লোড হয়নি। ইন্টারনেট সংযোগ পরীক্ষা করো।");
      return;
    }

    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    if (status) status.textContent = "PDF লোড হচ্ছে…";
    let timeoutId;

    try {
      loadingTask = pdfjsLib.getDocument({
        url,
        withCredentials: false,
        rangeChunkSize: 65536,
        disableAutoFetch: true
      });
      loadingTask.onProgress = updateLoadingProgress;

      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("PDF_LOAD_TIMEOUT"));
        }, 30000);
      });

      pdf = await Promise.race([loadingTask.promise, timeoutPromise]);
      clearTimeout(timeoutId);

      if (toolbar) toolbar.hidden = false;
      if (attribution) attribution.hidden = false;
      if (fallback) fallback.hidden = true;
      if (frame) frame.hidden = false;

      page = Math.min(loadProgress(), pdf.numPages);
      updateControls();
      await renderPage();
    } catch (error) {
      clearTimeout(timeoutId);
      console.error("PDF loading error:", error);

      if (error.message === "PDF_LOAD_TIMEOUT") {
        try {
          if (loadingTask) await loadingTask.destroy();
        } catch (destroyError) {
          console.warn("PDF task cleanup failed:", destroyError);
        }
        showFallback("৩০ সেকেন্ডেও PDF লোড হয়নি। সংযোগ ধীর, ফাইল বড়, অথবা উৎস সাড়া দিচ্ছে না। পরে আবার চেষ্টা করো বা মূল উৎস খোলো।");
        return;
      }

      let message = "PDF লোড করা যায়নি। বইটির PDF লিংক পরীক্ষা করো অথবা পরে চেষ্টা করো।";
      if (
        error.name === "UnknownErrorException" ||
        String(error.message || "").toLowerCase().includes("cors")
      ) {
        message = "উৎস থেকে PDF লোড করা যাচ্ছে না। উৎসের CORS বা সংযোগ-সীমাবদ্ধতা থাকতে পারে।";
      }
      showFallback(message);
    }
  }

  const bindClick = (id, callback) => {
    const element = $(id);
    if (element) element.addEventListener("click", callback);
  };

  bindClick("prevPage", () => {
    if (pdf && page > 1) {
      page--;
      renderPage();
    }
  });
  bindClick("nextPage", () => {
    if (pdf && page < pdf.numPages) {
      page++;
      renderPage();
    }
  });
  bindClick("zoomIn", () => {
    zoom = Math.min(zoom + 0.15, 2.5);
    renderPage();
  });
  bindClick("zoomOut", () => {
    zoom = Math.max(zoom - 0.15, 0.5);
    renderPage();
  });
  bindClick("fullscreen", async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      console.warn("Fullscreen unavailable:", error);
    }
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (pdf) renderPage();
    }, 250);
  });

  startPdf();
})();
