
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

  document.title = title + " — OpenShelf";
  $("bookTitle").textContent = title;
  $("sourceName").textContent = source;

  if (sourceUrl && /^https:\/\//i.test(sourceUrl)) {
    $("sourceLink").href = sourceUrl;
    $("sourceLink").hidden = false;
    $("fallbackLink").href = sourceUrl;
    $("fallbackLink").hidden = false;
  } else {
    $("sourceLink").hidden = true;
    $("fallbackLink").hidden = true;
  }

  function showFallback(message) {
    status.textContent = "Reader চালু করা যায়নি";
    $("fallbackMessage").textContent = message;
    toolbar.hidden = true;
    attribution.hidden = true;
    frame.hidden = true;
    fallback.hidden = false;
  }

  function saveProgress() {
    if (!url) return;

    try {
      localStorage.setItem(
        "openshelf-progress:" + url,
        String(page)
      );
    } catch (_) {}
  }

  function loadProgress() {
    if (!url) return 1;

    try {
      const saved = Number(
        localStorage.getItem("openshelf-progress:" + url)
      );

      return Number.isInteger(saved) && saved > 0 ? saved : 1;
    } catch (_) {
      return 1;
    }
  }

  function updateControls() {
    $("pageInfo").textContent = page + " / " + pdf.numPages;
    $("zoomLabel").textContent = Math.round(zoom * 100) + "%";
    $("prevPage").disabled = page <= 1;
    $("nextPage").disabled = page >= pdf.numPages;
  }

  async function renderPage() {
    if (!pdf) return;

    if (rendering) {
      renderAgain = true;
      return;
    }

    rendering = true;

    try {
      const pdfPage = await pdf.getPage(page);

      const containerWidth = Math.max(
        frame.clientWidth - 36,
        280
      );

      const baseViewport = pdfPage.getViewport({ scale: 1 });

      const fitScale = Math.min(
        containerWidth / baseViewport.width,
        1.5
      );

      const scale = fitScale * zoom;
      const viewport = pdfPage.getViewport({ scale });

      const outputScale = Math.min(
        window.devicePixelRatio || 1,
        2
      );

      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");

      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);

      canvas.style.width = viewport.width + "px";
      canvas.style.height = viewport.height + "px";

      frame.replaceChildren();

      const viewer = document.createElement("div");
      viewer.id = "pdfViewer";
      viewer.appendChild(canvas);
      frame.appendChild(viewer);

      await pdfPage.render({
        canvasContext: context,
        viewport,
        transform: outputScale !== 1
          ? [outputScale, 0, 0, outputScale, 0, 0]
          : null
      }).promise;

      updateControls();
      saveProgress();

      status.textContent = "PDF প্রস্তুত · পড়া চালিয়ে যাও";
    } catch (error) {
      console.error("PDF render error:", error);
      showFallback("এই পৃষ্ঠাটি প্রদর্শন করা যায়নি। আবার চেষ্টা করো।");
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

    const isArchive =
      host === "archive.org" ||
      host.endsWith(".archive.org");

    const isGutenberg =
      host === "gutenberg.org" ||
      host.endsWith(".gutenberg.org");

    const isOurProxy =
      host === "openshelf-pdf-proxydfa.tamimhasansiyam.workers.dev" &&
      parsed.pathname === "/";

    if (isArchive || isGutenberg) {
      return true;
    }

    if (isOurProxy) {
      const original = parsed.searchParams.get("url");

      if (!original) return false;

      try {
        const originalUrl = new URL(original);
        const originalHost = originalUrl.hostname.toLowerCase();

        return (
          originalUrl.protocol === "https:" &&
          (originalHost === "archive.org" ||
            originalHost.endsWith(".archive.org")) &&
          originalUrl.pathname.toLowerCase().endsWith(".pdf")
        );
      } catch (_) {
        return false;
      }
    }

    return false;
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

    status.textContent = "PDF ডাউনলোড ও প্রস্তুত হচ্ছে…";

    try {
      const loadingTask = pdfjsLib.getDocument({
        url,
        withCredentials: false,
        rangeChunkSize: 65536
      });

      pdf = await loadingTask.promise;

      toolbar.hidden = false;
      attribution.hidden = false;
      fallback.hidden = true;
      frame.hidden = false;

      page = Math.min(loadProgress(), pdf.numPages);

      updateControls();
      await renderPage();

    } catch (error) {
      console.error("PDF loading error:", error);

      let message =
        "PDF লোড করা যায়নি। বইটির PDF লিংক পরীক্ষা করো অথবা পরে চেষ্টা করো।";

      if (
        error.name === "UnknownErrorException" ||
        String(error.message || "").toLowerCase().includes("cors")
      ) {
        message =
          "উৎস থেকে PDF লোড করা যাচ্ছে না। Proxy বা উৎসের সংযোগ পরীক্ষা প্রয়োজন হতে পারে।";
      }

      showFallback(message);
    }
  }

  $("prevPage").onclick = () => {
    if (pdf && page > 1) {
      page--;
      renderPage();
    }
  };

  $("nextPage").onclick = () => {
    if (pdf && page < pdf.numPages) {
      page++;
      renderPage();
    }
  };

  $("zoomIn").onclick = () => {
    zoom = Math.min(zoom + 0.15, 2.5);
    renderPage();
  };

  $("zoomOut").onclick = () => {
    zoom = Math.max(zoom - 0.15, 0.5);
    renderPage();
  };

  $("fullscreen").onclick = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      console.warn("Fullscreen unavailable:", error);
    }
  };

  let resizeTimer;

  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (pdf) renderPage();
    }, 250);
  });

  startPdf();
})();
