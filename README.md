# PDF Editor

A free, open source PDF editor that runs entirely in the browser.

**Use it now: https://mycodeclub.github.io/PDF-Editor/**

- **Read:** select and copy text, or capture any area of a page as a picture.
- **Take notes:** keep one PDF open for reading and build your own beside it.
- **Create:** start a new PDF from a blank page, or paste into it with Ctrl+V.
- **Edit:** change existing text in its own font, add text and images, and add, delete, copy, rotate or reorder pages.
- **Print in black and white:** convert all or chosen pages to clear gray, plain 8-bit gray, or pure black and white.

Files are opened, edited and saved on your own device. There is no server, no upload, no account and no advertising.

## Run it

Needs Node 22.22.3 or newer (or 24.15+).

```
npm install
npm start          # http://localhost:4200
npm test           # Jasmine tests, in Chrome
npm run lint
npm run build      # static site in dist/pdf-editor/browser
npm run test:fidelity   # edits every line of each PDF in test/pdfs and compares pixels
```

Put your own PDFs in `test/pdfs` to include them in the fidelity check.

## Install as an app

The site is an installable app (PWA). `core/install.service.ts` works out how the visitor's browser installs it: a button in Chrome and Edge, or written steps on iPhone, iPad and Safari on a Mac. Everything needed to edit is stored on the first visit (`ngsw-config.json`), so it works offline. In Chrome and Edge on a computer, the installed app can also open PDF files directly.

## Structure

| Folder | What it does |
|---|---|
| `src/app/core/product.ts` | Product name, source link and creator credit. Change the name here, in `src/index.html` and in `public/manifest.webmanifest`. |
| `src/app/core/engine` | PDF work. Plain TypeScript with no Angular in it. |
| `src/app/core/document.store.ts` | The open document and every action on it (facade over the engine). |
| `src/app/core/drafts` | Autosave: `draft-db.ts` stores, `draft.service.ts` decides when. |
| `src/app/core/history.ts` | Undo and redo, using immutable snapshots. |
| `src/app/features` | `landing`, `editor`, `reader` (reading, copying, capturing) and `tone` (black-and-white dialog). |
| `src/app/shared` | Small reusable components. |

## How an edit keeps the page intact

1. The original bytes are never changed. Edits are stored as data (`model.ts`) and applied to a fresh copy each time.
2. On saving, only the edited text operators are removed from the page (`content-stream.ts`). The rest of its drawing instructions are kept byte for byte.
3. The new letters are added with the PDF's own font. Letters that did not change go back to their exact original positions.
4. The finished file is opened again and compared with the preview, pixel by pixel.

## How "clear gray" works

Plain gray keeps only brightness, so coloured panels print dark and yellow or orange text fades. `core/engine/tone.ts` first finds the flat areas of a page. The paper becomes white and panels become a light tint with an outline. Everything else is darkened by how much its colour differs from the area behind it. Converted pages are saved as 300 dpi pictures: 8 bits per pixel for the grays, 1 bit for black and white.

## Known limits

- Text is edited line by line. Paragraphs do not rewrap.
- Embedded fonts often hold only the letters already used. Missing letters use the closest Liberation font.
- Hindi, Arabic and similar scripts, scanned pages, and text inside grouped graphics cannot be edited.
- Pictures already in the PDF can be deleted but not moved.
- Text on converted (gray or black-and-white) pages can't be selected in the saved copy, and their links are removed.
- Autosave keeps the last five changed documents in the browser's own database (IndexedDB) on that device. Clearing browser data removes them, and PDFs with a password are not stored.
- Saving a changed copy invalidates a digital signature.

## Publish

**GitHub Pages (this repository).** Every push to `main` runs `.github/workflows/publish.yml`. It lints, tests and builds the app, then puts the result on the `gh-pages` branch. Nothing is published if a check fails.

One-time setup: in the repository, open **Settings > Pages**, set **Source** to **Deploy from a branch**, then choose `gh-pages` and `/ (root)`.

If you fork or rename the repository, change `/PDF-Editor/` in the `build:pages` script in `package.json` to `/<your repository name>/`.

**Any other static host.** Run `npm run build` and upload `dist/pdf-editor/browser`. Serve it over HTTPS and send unknown paths to `index.html`. If the site is not at the root of its domain, build with `npx ng build --base-href /your-path/`.

## Contributing

Issues and pull requests are welcome. Please run `npm run lint`, `npm run test:ci` and `npm run test:fidelity` first. Do not attach private PDFs to an issue.

## Licence

The code is released under the [MIT Licence](LICENSE). It is free to use, change and share.

It includes these projects under their own licences:

PDFium (Apache 2.0) through `@embedpdf/pdfium` (MIT), `@cantoo/pdf-lib` (MIT), Liberation fonts (see `public/fonts/LICENSE.txt`), Schibsted Grotesk (SIL OFL).

Created by Ankit Sahay.
