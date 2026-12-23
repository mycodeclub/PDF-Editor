import { copyFileSync, writeFileSync } from 'node:fs';

const out = 'dist/pdf-editor/browser';
copyFileSync(`${out}/index.html`, `${out}/404.html`); // GitHub Pages serves this for unknown paths, so app links still open
writeFileSync(`${out}/.nojekyll`, ''); // publish the files exactly as built
