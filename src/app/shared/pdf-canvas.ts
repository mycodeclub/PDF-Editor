import { Component, DestroyRef, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import { DocumentStore } from '../core/document.store';
import type { PageState } from '../core/engine/model';

const MAX_PIXELS = 12_000_000; // keeps phones from running out of memory at high zoom

/** Draws one page, only while it is near the screen, at the sharpness the screen needs. */
@Component({
  selector: 'app-pdf-canvas',
  template: '<canvas #canvas></canvas>',
  styles: ':host,canvas{display:block;width:100%;height:100%}',
})
export class PdfCanvas {
  readonly page = input.required<PageState>();
  readonly width = input.required<number>();

  private readonly store = inject(DocumentStore);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly near = signal(false);
  private drawing = false;
  private again = false;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const seen = new IntersectionObserver((e) => this.near.set(e[e.length - 1].isIntersecting), { rootMargin: '600px' });
    seen.observe(host);
    inject(DestroyRef).onDestroy(() => seen.disconnect());
    effect(() => {
      this.page();
      this.width();
      if (this.near()) void this.draw();
      else {
        const c = this.canvas().nativeElement;
        c.width = c.height = 0;
      }
    });
  }

  /** Fast typing asks for many draws; only the latest state is drawn once the current one is done. */
  private async draw() {
    if (this.drawing) {
      this.again = true;
      return;
    }
    this.drawing = true;
    try {
      do {
        this.again = false;
        const engine = this.store.engine(),
          page = this.page();
        if (!engine) return;
        const { w, h } = engine.size(page),
          dpr = Math.min(window.devicePixelRatio || 1, 3);
        const scale = Math.min((this.width() / w) * dpr, Math.sqrt(MAX_PIXELS / (w * h)));
        const bmp = await engine.render(page, scale),
          c = this.canvas().nativeElement;
        this.store.noteMissing(page.id, engine.substituted.get(page.id) ?? '');
        if (!this.near()) return;
        c.width = bmp.w;
        c.height = bmp.h;
        c.getContext('2d')!.putImageData(new ImageData(bmp.data, bmp.w, bmp.h), 0, 0);
        await new Promise(requestAnimationFrame);
      } while (this.again);
    } catch (e) {
      this.store.say(e instanceof Error ? e.message : 'This page could not be drawn.', 'error');
    } finally {
      this.drawing = false;
    }
  }
}
