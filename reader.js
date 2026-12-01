(() => {
  const params = new URLSearchParams(location.search);
  const pdfUrl = params.get("url");
  const title = params.get("title") || "OpenShelf Reader";
  const source = params.get("source") || "PDF";
  const sourceUrl = params.get("sourceUrl") || "";

  const $ = (id) => document.getElementById(id);
  const canvas = $("pdfCanvas");
  const ctx = canvas.getContext("2d");

  $("bookTitle").textContent = title;
  $("bookSource").textContent = source + " · PDF";
  $("sourceLink").href = sourceUrl || "#";
  $("errorSourceLink").href = sourceUrl || "#";

  $("backBtn").addEventListener("click", () => {
    if (history.length > 1) history.back();
    else location.href = "./index.html";
  });

  if (!pdfUrl || !window.pdfjsLib) {
    showError("PDF Reader বা PDF লিংক লোড হয়নি।");
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  let pdf = null;
  let page = 1;
  let scale = 1.15;
  let renderTask = null;

  function showError(message) {
    $("loadingState").hidden = true;
    $("errorState").hidden = false;
    $("errorMessage").textContent = message;
    canvas.style.display = "none";
  }

  async function renderPage() {
    if (!pdf) return;
    if (renderTask) {
      try { renderTask.cancel(); } catch (_) {}
    }

    const pdfPage = await pdf.getPage(page);
    const viewport = pdfPage.getViewport({ scale });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(viewport.width * pixelRatio);
    canvas.height = Math.floor(viewport.height * pixelRatio);
    canvas.style.width = Math.floor(viewport.width) + "px";
    canvas.style.height = Math.floor(viewport.height) + "px";

    const transform = pixelRatio !== 1
      ? [pixelRatio, 0, 0, pixelRatio, 0, 0]
      : null;

    renderTask = pdfPage.render({ canvasContext: ctx, viewport, transform });
    await renderTask.promise;

    $("pageNumber").value = page;
    $("pageCount").textContent = pdf.numPages;
    $("prevPage").disabled = page <= 1;
    $("nextPage").disabled = page >= pdf.numPages;
    $("zoomLabel").textContent = Math.round(scale * 100) + "%";
    $("loadingState").hidden = true;
    canvas.style.display = "block";
  }

  pdfjsLib.getDocument({ url: pdfUrl, withCredentials: false }).promise
    .then((document) => {
      pdf = document;
      $("pageCount").textContent = pdf.numPages;
      return renderPage();
    })
    .catch((error) => {
      console.error(error);
      showError(
        "PDF ফাইলটি লোড করা যায়নি। উৎসটি CORS অনুমতি না দিলে বা ফাইলটি সীমাবদ্ধ হলে " +
        "ব্রাউজারের ভেতরে দেখানো সম্ভব নয়।"
      );
    });

  $("prevPage").onclick = () => {
    if (page > 1) { page--; renderPage().catch(console.error); }
  };
  $("nextPage").onclick = () => {
    if (pdf && page < pdf.numPages) { page++; renderPage().catch(console.error); }
  };
  $("pageNumber").addEventListener("change", () => {
    if (!pdf) return;
    const value = Math.max(1, Math.min(pdf.numPages, Number($("pageNumber").value) || 1));
    page = value;
    renderPage().catch(console.error);
  });
  $("zoomOut").onclick = () => {
    scale = Math.max(.55, scale - .15);
    renderPage().catch(console.error);
  };
  $("zoomIn").onclick = () => {
    scale = Math.min(2.5, scale + .15);
    renderPage().catch(console.error);
  };
  $("fullScreen").onclick = () => {
    const stage = $("readerStage");
    if (!document.fullscreenElement) stage.requestFullscreen?.();
    else document.exitFullscreen?.();
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" && page > 1) {
      page--; renderPage().catch(console.error);
    }
    if (event.key === "ArrowRight" && pdf && page < pdf.numPages) {
      page++; renderPage().catch(console.error);
    }
  });
})();
