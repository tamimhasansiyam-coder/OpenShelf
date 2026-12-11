(() => {
  "use strict";

  const PDF_LIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
  const CACHE_NAME = "openshelf-pdf-engine-v1";
  const LIB_TIMEOUT_MS = 20000;
  const MAX_FILES = 30;
  const TOOLS = {
    merge: { title: "Merge PDFs", help: "Choose two or more PDF files. They will be combined in the order shown below.", accept: ".pdf,application/pdf", multiple: true, hint: "PDF files · Multiple files supported", action: "Merge PDFs" },
    extract: { title: "Extract pages", help: "Choose one PDF and enter the page numbers you want to keep.", accept: ".pdf,application/pdf", multiple: false, hint: "One PDF file", action: "Extract selected pages" },
    reorder: { title: "Reorder pages", help: "Choose one PDF and enter the complete new page order.", accept: ".pdf,application/pdf", multiple: false, hint: "One PDF file", action: "Reorder pages" },
    rotate: { title: "Rotate pages", help: "Choose one PDF. The selected angle will be applied to every page.", accept: ".pdf,application/pdf", multiple: false, hint: "One PDF file", action: "Rotate PDF" },
    remove: { title: "Remove pages", help: "Choose one PDF and enter the page numbers you want to remove.", accept: ".pdf,application/pdf", multiple: false, hint: "One PDF file", action: "Remove selected pages" },
    images: { title: "Images to PDF", help: "Choose JPG or PNG images. They will become pages in one PDF, in the order shown.", accept: ".jpg,.jpeg,.png,image/jpeg,image/png", multiple: true, hint: "JPG and PNG images · Multiple files supported", action: "Create PDF" }
  };

  const state = { tool: "merge", files: [], busy: false, downloadUrl: "", libraryPromise: null, offlineReady: false };
  const el = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    ["fileInput", "browseButton", "dropZone", "fileArea", "fileCount", "fileList", "clearFiles", "activeToolTitle", "activeToolHelp", "acceptedTypes", "toolOptions", "rangeLabel", "pageRange", "rangeHelp", "angleLabel", "rotateAngle", "orderLabel", "pageOrder", "orderHelp", "runButton", "statusBox", "downloadLink"].forEach(id => {
      el[id] = document.getElementById(id);
    });

    document.querySelectorAll("[data-tool]").forEach(button => {
      button.addEventListener("click", () => selectTool(button.dataset.tool));
    });
    el.browseButton.addEventListener("click", event => { event.stopPropagation(); el.fileInput.click(); });
    el.dropZone.addEventListener("click", event => {
      if (event.target.closest("button")) return;
      el.fileInput.click();
    });
    el.fileInput.addEventListener("change", () => { addFiles(Array.from(el.fileInput.files || [])); el.fileInput.value = ""; });
    el.clearFiles.addEventListener("click", clearFiles);
    el.runButton.addEventListener("click", runSelectedTool);
    ["dragenter", "dragover"].forEach(type => el.dropZone.addEventListener(type, event => {
      event.preventDefault(); event.dataTransfer.dropEffect = "copy"; el.dropZone.classList.add("is-dragging");
    }));
    ["dragleave", "drop"].forEach(type => el.dropZone.addEventListener(type, event => {
      event.preventDefault(); el.dropZone.classList.remove("is-dragging");
    }));
    el.dropZone.addEventListener("drop", event => addFiles(Array.from(event.dataTransfer.files || [])));
    window.addEventListener("beforeunload", revokeDownload);
    registerOfflineShell();
    selectTool("merge");
  }

  function selectTool(toolName) {
    if (!TOOLS[toolName] || state.busy) return;
    state.tool = toolName;
    clearFiles();
    const config = TOOLS[toolName];
    el.activeToolTitle.textContent = config.title;
    el.activeToolHelp.textContent = config.help;
    el.fileInput.accept = config.accept;
    el.fileInput.multiple = config.multiple;
    el.acceptedTypes.textContent = config.hint;
    el.pageRange.value = "";
    el.pageOrder.value = "";
    el.rotateAngle.value = "90";
    el.rangeLabel.hidden = !["extract", "remove"].includes(toolName);
    el.pageRange.hidden = !["extract", "remove"].includes(toolName);
    el.rangeHelp.hidden = !["extract", "remove"].includes(toolName);
    el.rangeLabel.firstChild.textContent = toolName === "remove" ? "Pages to remove " : "Pages to extract ";
    el.angleLabel.hidden = toolName !== "rotate";
    el.rotateAngle.hidden = toolName !== "rotate";
    el.orderLabel.hidden = toolName !== "reorder";
    el.pageOrder.hidden = toolName !== "reorder";
    el.orderHelp.hidden = toolName !== "reorder";
    el.toolOptions.hidden = !["extract", "remove", "rotate", "reorder"].includes(toolName);
    document.querySelectorAll("[data-tool]").forEach(button => {
      const active = button.dataset.tool === toolName;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    hideStatus();
    updateRunButton();
  }

  function addFiles(incoming) {
    if (state.busy || !incoming.length) return;

    const singleFileTool = !TOOLS[state.tool].multiple;
    const allowed = incoming.filter(isAllowedFile);
    const rejected = incoming.length - allowed.length;
    const capacity = singleFileTool
      ? Math.max(0, 1 - state.files.length)
      : Math.max(0, MAX_FILES - state.files.length);
    const additions = allowed.slice(0, capacity);

    state.files.push(...additions);

    if (rejected) {
      showStatus(`${rejected} file(s) skipped. Choose ${state.tool === "images" ? "JPG or PNG images" : "PDF files"}.`, "error");
    } else if (allowed.length > capacity) {
      showStatus(
        singleFileTool
          ? "This tool accepts one file only. Extra files were skipped."
          : `You can select up to ${MAX_FILES} files. Extra files were skipped.`,
        "error"
      );
    } else {
      hideStatus();
    }

    renderFiles();
    updateRunButton();
  }

  function isAllowedFile(file) {
    const name = file.name.toLowerCase();
    if (state.tool === "images") return /\.(jpe?g|png)$/.test(name) || ["image/jpeg", "image/png"].includes(file.type);
    return name.endsWith(".pdf") || file.type === "application/pdf";
  }

  function renderFiles() {
    el.fileList.replaceChildren();
    el.fileArea.hidden = state.files.length === 0;
    el.fileCount.textContent = `${state.files.length} file${state.files.length === 1 ? "" : "s"} selected`;
    state.files.forEach((file, index) => {
      const item = document.createElement("li");
      item.className = "file-row";
      const type = document.createElement("span");
      type.className = "file-type";
      type.textContent = state.tool === "images" ? file.name.split(".").pop().slice(0, 4).toUpperCase() : "PDF";
      const meta = document.createElement("span");
      meta.className = "file-meta";
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = file.name;
      name.title = file.name;
      const size = document.createElement("span");
      size.className = "file-size";
      size.textContent = formatBytes(file.size);
      meta.append(name, size);
      const controls = document.createElement("span");
      controls.className = "file-controls";
      const moveUp = document.createElement("button");
      moveUp.className = "file-order";
      moveUp.type = "button";
      moveUp.textContent = "↑";
      moveUp.disabled = index === 0;
      moveUp.setAttribute("aria-label", `Move ${file.name} up`);
      moveUp.addEventListener("click", () => moveFile(index, -1));
      const moveDown = document.createElement("button");
      moveDown.className = "file-order";
      moveDown.type = "button";
      moveDown.textContent = "↓";
      moveDown.disabled = index === state.files.length - 1;
      moveDown.setAttribute("aria-label", `Move ${file.name} down`);
      moveDown.addEventListener("click", () => moveFile(index, 1));
      const remove = document.createElement("button");
      remove.className = "file-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${file.name}`);
      remove.addEventListener("click", () => {
        state.files.splice(index, 1);
        renderFiles();
        updateRunButton();
        hideStatus();
      });
      controls.append(moveUp, moveDown, remove);
      item.append(type, meta, controls);
      el.fileList.append(item);
    });
  }

  function moveFile(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= state.files.length || state.busy) return;
    [state.files[index], state.files[target]] = [state.files[target], state.files[index]];
    renderFiles();
    hideStatus();
  }

  function clearFiles() {
    state.files = [];
    renderFiles();
    updateRunButton();
    if (el.statusBox) hideStatus();
  }

  function updateRunButton() {
    if (!el.runButton) return;
    const minimum = state.tool === "merge" ? 2 : 1;
    const ready = state.files.length >= minimum && !state.busy;
    el.runButton.disabled = !ready;
    el.runButton.innerHTML = ready ? `${TOOLS[state.tool].action} <span aria-hidden="true">→</span>` : `Choose ${minimum === 2 ? "at least 2 files" : "a file"} to continue <span aria-hidden="true">→</span>`;
  }

  async function runSelectedTool() {
    if (state.busy || !state.files.length) return;
    state.busy = true;
    revokeDownload();
    el.downloadLink.hidden = true;
    el.runButton.disabled = true;
    el.runButton.textContent = "Working on your files…";
    showStatus("Preparing your files on this device. Large PDFs may take a little longer.", "info");
    try {
      const PDFLib = await loadPdfLibrary();
      let result;
      if (state.tool === "images") result = await imagesToPdf(PDFLib, state.files);
      else if (state.tool === "merge") result = await mergePdfs(PDFLib, state.files);
      else if (state.tool === "extract") result = await extractPages(PDFLib, state.files[0]);
      else if (state.tool === "reorder") result = await reorderPages(PDFLib, state.files[0]);
      else if (state.tool === "rotate") result = await rotatePdf(PDFLib, state.files[0]);
      else if (state.tool === "remove") result = await removePages(PDFLib, state.files[0]);
      if (!result || !result.bytes || !result.bytes.length) throw new Error("The output file is empty. Please try another source file.");
      deliverFile(result.bytes, result.name);
      const offlineNote = state.offlineReady ? " The PDF engine is saved for offline use on this device." : " The PDF engine may need an internet connection next time.";
      showStatus(`Done. Your file is ready (${formatBytes(result.bytes.length)}). The original files were not changed.${offlineNote}`, "success");
    } catch (error) {
      showStatus(readableError(error), "error");
    } finally {
      state.busy = false;
      updateRunButton();
    }
  }

  async function loadPdfLibrary() {
    if (window.PDFLib) return window.PDFLib;
    if (state.libraryPromise) return state.libraryPromise;
    state.libraryPromise = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), LIB_TIMEOUT_MS);
      try {
        let response;
        if ("caches" in window) {
          const cache = await caches.open(CACHE_NAME);
          response = await cache.match(PDF_LIB_URL);
          if (response) {
            state.offlineReady = true;
          } else {
            response = await fetch(PDF_LIB_URL, { mode: "cors", signal: controller.signal, credentials: "omit" });
            if (!response.ok) throw new Error(`PDF engine download failed (${response.status}).`);
            try {
              await cache.put(PDF_LIB_URL, response.clone());
              state.offlineReady = true;
            } catch (cacheError) {
              state.offlineReady = false;
            }
          }
        } else {
          state.offlineReady = false;
          response = await fetch(PDF_LIB_URL, { mode: "cors", signal: controller.signal, credentials: "omit" });
          if (!response.ok) throw new Error(`PDF engine download failed (${response.status}).`);
        }
        const source = await response.text();
        if (!source || source.length < 100000) throw new Error("The PDF engine could not be loaded completely. Check your connection and try again.");
        await executeLibrarySource(source);
        if (!window.PDFLib) throw new Error("The PDF engine loaded but did not initialize.");
        return window.PDFLib;
      } catch (error) {
        if (error.name === "AbortError") throw new Error("The PDF engine took too long to load. Connect to the internet once, then try again.");
        if (error instanceof TypeError) throw new Error("The PDF engine is not available. Connect to the internet once to prepare offline use.");
        throw error;
      } finally {
        window.clearTimeout(timeout);
        state.libraryPromise = null;
      }
    })();
    return state.libraryPromise;
  }

  function executeLibrarySource(source) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([source], { type: "text/javascript" });
      const objectUrl = URL.createObjectURL(blob);
      const script = document.createElement("script");
      script.src = objectUrl;
      script.onload = () => { URL.revokeObjectURL(objectUrl); resolve(); };
      script.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error("The PDF engine could not start in this browser.")); };
      document.head.append(script);
    });
  }

  async function readPdf(PDFLib, file) {
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength < 8) throw new Error(`${file.name} is too small to be a valid PDF.`);
    try {
      return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (error) {
      if (/encrypted|password/i.test(error.message || "")) throw new Error(`${file.name} is password-protected. Remove its password before using this tool.`);
      throw new Error(`${file.name} could not be opened. It may be damaged, encrypted, or unsupported.`);
    }
  }

  async function mergePdfs(PDFLib, files) {
    const output = await PDFLib.PDFDocument.create();
    for (const file of files) {
      const source = await readPdf(PDFLib, file);
      const pages = await output.copyPages(source, source.getPageIndices());
      pages.forEach(page => output.addPage(page));
    }
    return { bytes: await output.save(), name: "openshelf-merged.pdf" };
  }

  async function extractPages(PDFLib, file) {
    const source = await readPdf(PDFLib, file);
    const indices = parsePageRanges(el.pageRange.value, source.getPageCount());
    const output = await PDFLib.PDFDocument.create();
    const pages = await output.copyPages(source, indices);
    pages.forEach(page => output.addPage(page));
    return { bytes: await output.save(), name: makeOutputName(file.name, "pages") };
  }

  async function removePages(PDFLib, file) {
    const source = await readPdf(PDFLib, file);
    const removed = new Set(parsePageRanges(el.pageRange.value, source.getPageCount()));
    const kept = source.getPageIndices().filter(index => !removed.has(index));
    if (!kept.length) throw new Error("You cannot remove every page. Leave at least one page in the PDF.");
    const output = await PDFLib.PDFDocument.create();
    const pages = await output.copyPages(source, kept);
    pages.forEach(page => output.addPage(page));
    return { bytes: await output.save(), name: makeOutputName(file.name, "edited") };
  }

  async function reorderPages(PDFLib, file) {
    const source = await readPdf(PDFLib, file);
    const count = source.getPageCount();
    const raw = el.pageOrder.value.trim();
    if (!raw) throw new Error("Enter the new page order, for example: 3, 1, 2.");
    const order = raw.split(",").map(value => Number(value.trim()));
    if (order.some(value => !Number.isInteger(value) || value < 1 || value > count)) throw new Error(`Use whole page numbers from 1 to ${count}.`);
    if (order.length !== count || new Set(order).size !== count) throw new Error(`Enter every page exactly once. This PDF has ${count} pages.`);
    const output = await PDFLib.PDFDocument.create();
    const pages = await output.copyPages(source, order.map(value => value - 1));
    pages.forEach(page => output.addPage(page));
    return { bytes: await output.save(), name: makeOutputName(file.name, "reordered") };
  }

  async function rotatePdf(PDFLib, file) {
    const source = await readPdf(PDFLib, file);
    const angle = Number(el.rotateAngle.value);
    if (![90, 180, 270].includes(angle)) throw new Error("Choose a rotation of 90, 180, or 270 degrees.");
    source.getPages().forEach(page => {
      const current = page.getRotation().angle;
      page.setRotation(PDFLib.degrees(((current + angle) % 360 + 360) % 360));
    });
    return { bytes: await source.save(), name: makeOutputName(file.name, "rotated") };
  }

  async function imagesToPdf(PDFLib, files) {
    const output = await PDFLib.PDFDocument.create();
    for (const file of files) {
      const bytes = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      let image;
      if (lower.endsWith(".png") || file.type === "image/png") image = await output.embedPng(bytes);
      else if (/\.jpe?g$/.test(lower) || file.type === "image/jpeg") image = await output.embedJpg(bytes);
      else throw new Error(`${file.name} is not a supported JPG or PNG image.`);
      const maxWidth = 595.28;
      const maxHeight = 841.89;
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
      const width = image.width * scale;
      const height = image.height * scale;
      const page = output.addPage([Math.max(width, 1), Math.max(height, 1)]);
      page.drawImage(image, { x: 0, y: 0, width, height });
    }
    return { bytes: await output.save(), name: "openshelf-images.pdf" };
  }

  function parsePageRanges(value, pageCount) {
    const raw = value.trim();
    if (!raw) throw new Error("Enter page numbers, for example: 1, 3-5.");
    const result = new Set();
    for (const part of raw.split(",")) {
      const token = part.trim();
      if (!token) throw new Error("There is an empty item in the page list. Use a format such as 1, 3-5.");
      const match = token.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!match) throw new Error(`“${token}” is not a valid page number or range.`);
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : start;
      if (start < 1 || end < start || end > pageCount) throw new Error(`Page range “${token}” is outside this PDF. It has ${pageCount} pages.`);
      for (let page = start; page <= end; page += 1) result.add(page - 1);
    }
    return [...result].sort((a, b) => a - b);
  }

  function deliverFile(bytes, filename) {
    const blob = new Blob([bytes], { type: "application/pdf" });
    state.downloadUrl = URL.createObjectURL(blob);
    el.downloadLink.href = state.downloadUrl;
    el.downloadLink.download = filename;
    el.downloadLink.hidden = false;
    el.downloadLink.focus({ preventScroll: false });
  }

  function revokeDownload() {
    if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
    state.downloadUrl = "";
    if (el.downloadLink) { el.downloadLink.removeAttribute("href"); el.downloadLink.hidden = true; }
  }

  function makeOutputName(original, suffix) {
    const base = original.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 90) || "document";
    return `${base}-${suffix}.pdf`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB"];
    let size = bytes / 1024;
    let index = 0;
    while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
    return `${size.toFixed(size >= 10 ? 1 : 2)} ${units[index]}`;
  }

  function readableError(error) {
    const message = error && typeof error.message === "string" ? error.message : "Something went wrong while processing this file.";
    return message.length > 300 ? `${message.slice(0, 297)}…` : message;
  }

  function showStatus(message, kind) {
    el.statusBox.textContent = message;
    el.statusBox.className = `status-box${kind === "error" ? " is-error" : kind === "success" ? " is-success" : ""}`;
    el.statusBox.hidden = false;
  }

  function hideStatus() {
    if (!el.statusBox) return;
    el.statusBox.hidden = true;
    el.statusBox.textContent = "";
    el.statusBox.className = "status-box";
  }

  function registerOfflineShell() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("./tools-sw.js").catch(() => {
      // PDF processing still works online; offline page caching may be unavailable.
    });
  }
})();