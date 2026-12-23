import { Injectable } from '@angular/core';

export interface PrintSheet {
  image: Blob;
  w: number;
  h: number;
}

/** Opens the browser's print dialog, which lists every printer the device can reach. */
@Injectable({ providedIn: 'root' })
export class PrintService {
  /**
   * Browsers with a built-in PDF viewer print the real PDF, so text stays sharp.
   * Phones and Safari cannot print a PDF from inside a page, so they get page images instead.
   */
  readonly canPrintPdf = navigator.pdfViewerEnabled && !/^((?!chrome|android).)*safari/i.test(navigator.userAgent);
  private cleanUp: (() => void) | null = null;

  async printPdf(bytes: Uint8Array): Promise<void> {
    this.cleanUp?.();
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    const frame = document.createElement('iframe');
    frame.title = 'Document to print';
    // Off screen rather than hidden: a hidden frame prints blank in some browsers.
    frame.style.cssText = 'position:fixed;right:100%;bottom:100%;width:800px;height:800px;border:0';
    this.cleanUp = () => {
      frame.remove();
      URL.revokeObjectURL(url);
      this.cleanUp = null;
    };
    await new Promise<void>((done, fail) => {
      frame.onload = () => done();
      frame.onerror = () => fail(new Error('The print view could not be opened. Save the PDF and print the saved file.'));
      frame.src = url;
      document.body.append(frame);
    });
    await new Promise((done) => setTimeout(done, 300)); // the PDF viewer finishes starting just after "load"
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    // The frame stays until the next print: removing it would close a dialog that is still open.
  }

  async printSheets(sheets: PrintSheet[]): Promise<void> {
    this.cleanUp?.();
    const box = document.createElement('div'),
      urls: string[] = [],
      style = document.createElement('style');
    box.className = 'print-sheets';
    style.textContent = `@page { size: ${sheets[0].w}pt ${sheets[0].h}pt; margin: 0 }`;
    this.cleanUp = () => {
      box.remove();
      style.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));
      this.cleanUp = null;
    };
    for (const s of sheets) {
      const img = new Image();
      urls.push((img.src = URL.createObjectURL(s.image)));
      box.append(img);
    }
    document.head.append(style);
    document.body.append(box);
    await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode()));
    window.print();
  }
}
