# Inkfold

**[Open local reader ↗](http://127.0.0.1:4177/manga)** · [Browse the public catalog](https://michaelparker33.github.io/inkfold/)

The local link opens Inkfold on the device you're using. On your Mac, double-click **Open Inkfold.command** if the reader is stopped.

The public website supports search, filters, title details, and a Saved list in your browser. Chapter reading requires the local app running on the same device. Select a title and chapter, then choose **Open local reader**. The public catalog and local app keep separate browser settings.

Inkfold is a local manga reader. The project includes the reader, catalog, and interface assets. Downloaded chapters, cached covers, private image lists, logs, and browser settings stay out of Git.

## Run the reader

With Node.js 22 or newer installed, run these commands from a terminal.

```sh
git clone https://github.com/michaelparker33/inkfold.git
cd inkfold
npm start
```

Open [Inkfold](http://127.0.0.1:4177/manga#) in a browser on the same machine. No dependencies need installing. On macOS you can also double-click **Open Inkfold.command**. Leave the terminal open while reading and press Control-C to stop.

The GitHub repository is public. The reader runs on your computer and uses its Node.js server for chapter lookups and image delivery. It listens on the loopback interface only. A fresh clone starts with zero downloaded chapters.

## Reading without growing the library

Automatic downloads are off. Launching Inkfold only starts the reader. It uses existing files first, then requests missing pages and covers over the internet. The reader keeps new images in memory while loading them and sends `Cache-Control: no-store`. It never adds book lists, covers, pages or chapter indexes to the library. Bookmarks, reading position and language preferences still use a small amount of browser storage. The saved library and local app continue to occupy disk space.

[Downloads](http://127.0.0.1:4177/downloads) lists the complete chapters already on this Mac and refreshes every five seconds. Select a chapter to open it. Run `npm run archive:status` for counts or `npm run verify` to check the local files.

### Optional offline downloads

Only use these commands if you want to **use disk space**. The separate `npm run archive` worker saves queued chapters and missing covers. It pauses at 50 GiB free and pauses a source on a denial or rate limit. Control-C stops a foreground run. The reader never starts this worker.

An interrupted chapter retains its images. The worker publishes a chapter index only after checking all its pages. It removes that chapter’s private image list in `cache/.incoming/pages` on completion. Do not share those lists. The worker records failures in `cache/archive-errors.jsonl` without image URLs. It does not read browser credentials or request session-only lists.

### Supplying another batch

Use `node plan.js 50 --books` for missing book listings and `node plan.js 50` for missing chapter listings in known books. Add `--all-providers` to include sources with other reader formats. Planning is read-only. For supported sources, supply an authorized JSON export to `python3 ingest.py <file>`. Each record in the array is `[relativePath, httpStatus, truncated, content]` with the book or image list as the final field. The importer accepts numeric book IDs and chapter numbers, reports unsupported entries, and writes the supported records atomically. A running worker checks for new records between chapters. A valid page list lets the reader request images on demand, while offline reading requires the actual images.

## What is local

- The captured [Inkfold page](https://mnim.app/manga), its fonts, leaf icon, hero illustration, and 76,559-title catalog are in `public/manga`. Edit `public/manga/index.html` for the layout and `client.js` for browsing and reading. It keeps the original language, filter, bookmark and reader controls.
- Covers and book lists are stored under `cache/covers` and `cache/books`. Chapter images and their local indexes live under `cache/chapters/<id>B/<chapter>`. Keep the cache if you move the folder. A chapter is complete when its directory contains `index.json`.
- Run `npm run verify` to count the actual downloaded pages and check the opening chapter for each of the first 36 books. To test local files while the regular server is running, use `OFFLINE=1 PORT=4178 npm start` and open [the offline test server](http://127.0.0.1:4178/manga#).

## What still needs the internet

All reading stays in the local app. The reader uses a saved chapter when one exists and requests missing pages on demand. It only sends provider requests for the selected title, its chapter and the covers currently in view. It never forwards browser cookies or authorization headers. The reader has no login, external frames, provider buttons or social posting prompts.

Inkfold looks for matching public chapter lists, merges them by chapter number and keeps the selected language. For English titles, it can use the public MangaKatana reader, including a single exact search result or an exact catalog alias. The server checks the selected chapter against its canonical URL and advertised page count. It reads literal image addresses without executing page scripts. MangaDex releases are matched by catalog ID or a single exact title match and include plain-text provider and group credits. The [MangaDex API](https://api.mangadex.org/docs/) is for free, ad-free use. The [MangaDex@Home protocol](https://api.mangadex.org/docs/04-chapter/retrieving-chapter/) includes a delivery report for volunteer image servers with the remote image URL, success, cache status, byte count and elapsed time.

If a source lacks a chapter, the server checks compatible alternatives. **Try again** refreshes failed media and gives another source priority when available. An entry in the catalog or chapter selector does not guarantee that a provider currently offers the pages. A missing release stays unavailable inside the reader. The app does not send you to another website.

The catalog uses popularity data by [patelris on Kaggle](https://www.kaggle.com/datasets/patelris/anime-and-manga-dataset-2026), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The original site matched titles to that ranking.

Bookmarks, history and language live in this browser at this exact address. They are separate from the live site. Use the same port and hostname to keep them.

## Development

- `server.js` serves the captured page from loopback and handles the original reader API routes. `mirror.js` manages the local files. `mangadex.js` and `mangakatana.js` handle public chapter lists and image delivery.
- `npm run check` checks syntax. `npm test` runs the offline and simulated online tests without contacting the site. `npm run verify -- --shelf` checks the first shelf against the files on disk.
- `npm run import -- covers 108` fills in missing covers from the first three pages. The separate one-time chapter import takes previously obtained book and page JSON from `.inspect/incoming/{book,pages}`. Normal reading needs no import or temporary files.


## Build the GitHub Pages catalog

Run `npm run build:pages -- <new-directory>` with an unused output path. Serve the result at `/inkfold/`. The `gh-pages` branch contains only that directory's contents, including an alias at `/inkfold/manga/`. Rebuild it after changing the catalog or client. Cover images load from remote hosts. The build reads the checked-in catalog and seed metadata and never consults a running server or a cache directory.
