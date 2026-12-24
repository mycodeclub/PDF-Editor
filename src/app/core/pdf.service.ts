import { Injectable } from '@angular/core';
import { grayJpeg } from './files';
import type { PdfEngine } from './engine/engine';

/** Loads the PDF engine once, on first use, so the landing page stays light. */
@Injectable({ providedIn: 'root' })
export class PdfService {
  private engine?: Promise<PdfEngine>;

  ready(): Promise<PdfEngine> {
    return (this.engine ??= this.start().catch((e) => {
      this.engine = undefined;
      throw e;
    }));
  }

  private async start(): Promise<PdfEngine> {
    const { PdfEngine } = await import('./engine/engine');
    const engine = new PdfEngine(
      () => fetchAsset('pdfium.wasm'),
      async (name) => new Uint8Array(await fetchAsset(`fonts/${name}`)),
      grayJpeg,
    );
    await engine.start();
    return engine;
  }
}

/** Reads one of this app's own static files. This is the only network access in the app. */
export async function fetchAsset(path: string): Promise<ArrayBuffer> {
  const res = await fetch(new URL(path, document.baseURI));
  if (!res.ok) throw new Error('Part of the editor could not be loaded. Check your connection and try again.');
  return res.arrayBuffer();
}
