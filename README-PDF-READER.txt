# OpenShelf PDF Reader Update

This patch keeps the existing OpenShelf homepage and visual design. It adds an internal PDF.js reader page and replaces `app.js`.

## Files
- `app.js` — replace the existing repository file with this version.
- `reader.html` — add at the repository root.
- `reader.css` — add at the repository root.
- `reader.js` — add at the repository root.

Do not replace `index.html` or `styles.css`.

## What it does
- Adds an OpenShelf Reader screen with page navigation, zoom, and fullscreen.
- For Internet Archive results, checks item metadata and offers PDF.js only when a non-private PDF file is exposed and no obvious access restriction is reported.
- Keeps the source record available as a fallback.
- Does not bypass loans, DRM, or access restrictions.

## Important limitation
PDF.js loads remote PDFs in the browser. The source server must permit cross-origin access (CORS). If the source blocks browser access, the reader will show an error and the user must use the source's official reader. The current other providers (Open Library, Gutenberg, Google Books) do not reliably expose unrestricted PDF files through this prototype, so their source preview/reader remains the correct route.

PDF.js is loaded from cdnjs (version 3.11.174), so the reader needs an internet connection to load the library unless you later vendor the PDF.js distribution into the repository.
