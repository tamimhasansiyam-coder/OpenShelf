# OpenShelf

OpenShelf is a free, open-source PWA prototype for discovering books across public digital-library catalogs.

## Current prototype
- Search: Internet Archive, Open Library, Project Gutenberg (Gutendex), Google Books.
- Results link to the source's own reader, preview, or record.
- Bookmarks are stored locally in IndexedDB.
- PWA shell can be installed and reopened offline.
- No book files are downloaded automatically.

## Important access and storage notes
- Search metadata and book availability are controlled by each provider.
- Internet Archive lending and access restrictions are respected.
- Google Books may provide metadata or limited previews only.
- Offline book downloads are not implemented in this first prototype. A later version should add explicit per-source download support only for files that are legally downloadable, plus a storage quota/clear-cache screen.
- Browser caching stores only the app shell, not full books. Some browser storage is still used.

## Run locally
Serve this folder over localhost or HTTPS (service workers require a secure context). For example:
`python -m http.server 8000`

## Deploy free
Upload the repository to GitHub, then connect it to Cloudflare Pages as a static site. Build command: leave blank. Output directory: `/`.

## License
MIT. See LICENSE.

## Sources
- Internet Archive Advanced Search API
- Open Library Search API
- Gutendex API (Project Gutenberg catalog)
- Google Books Volumes API

Provider APIs, content, trademarks, and book licenses remain the property of their respective owners. This project is not affiliated with those providers.
