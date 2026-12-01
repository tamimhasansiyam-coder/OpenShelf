# OpenShelf

A free-first bilingual digital-library PWA prototype.

## Files
- `index.html` — app structure and navigation
- `styles.css` — responsive charcoal + teal UI
- `app.js` — catalog search, source filters, bookmarks and reader shell
- `sw.js` — app-shell caching only

## Sources
Internet Archive, Open Library, Project Gutenberg (Gutendex), Google Books, Bengali Wikisource.

## Important
The in-app reader uses provider-authorized HTML/embedded readers where supported. Some providers block embedding or require login/borrowing; in those cases the source link is provided. This app does not bypass DRM, loans, or copyright restrictions. Offline book-file downloads are not implemented; only the app shell and bookmarks are cached/stored locally.

## Deploy
Static hosting: no build command; output directory `/`.
