import { Component, ElementRef, afterNextRender, computed, inject, output, signal, viewChild } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import { inkCoverage, toTone, type Tone } from '../../core/engine/tone';
import { parsePages } from '../../core/files';

interface Choice {
  tone: Tone | null;
  name: string;
  about: string;
  url: string;
  ink: number | null;
}

/** Shows the current page in each black-and-white style, then converts the chosen pages. */
@Component({ selector: 'app-tone-dialog', templateUrl: './tone-dialog.html', styleUrl: './tone-dialog.css' })
export class ToneDialog {
  readonly closed = output<void>();
  protected readonly store = inject(DocumentStore);
  private readonly box = viewChild.required<ElementRef<HTMLDialogElement>>('box');
  protected readonly choices = signal<Choice[]>([
    { tone: 'clear', name: 'Clear gray', about: 'Best for most pages. White paper, dark text, light panels.', url: '', ink: null },
    { tone: 'gray', name: 'Plain 8-bit gray', about: 'Keeps every shade. Best for photos.', url: '', ink: null },
    { tone: 'mono', name: 'Black and white', about: 'No gray at all. Best for text and old printers.', url: '', ink: null },
    { tone: null, name: 'Colour', about: 'Puts the original colours back.', url: '', ink: null },
  ]);
  protected readonly picked = signal<Tone | null>('clear');
  protected readonly scope = signal<'all' | 'this' | 'some'>('all');
  protected readonly range = signal('');
  protected readonly number = computed(
    () =>
      Math.max(
        0,
        this.store.pages().findIndex((p) => p.id === this.store.currentPage()),
      ) + 1,
  );
  protected readonly pages = computed(() => {
    const n = this.store.pages().length;
    return this.scope() === 'all'
      ? Array.from({ length: n }, (_, i) => i + 1)
      : this.scope() === 'this'
        ? [this.number()]
        : parsePages(this.range(), n);
  });
  /** One scale for all bars, so their lengths can be compared. */
  protected readonly most = computed(() => Math.max(1, ...this.choices().map((c) => c.ink ?? 0)));

  constructor() {
    afterNextRender(() => {
      this.box().nativeElement.showModal();
      void this.preview();
    });
  }
  private async preview() {
    const engine = this.store.engine()!,
      page = this.store.pages()[this.number() - 1],
      { w } = engine.size(page);
    const { data, w: pw, h: ph } = await engine.render({ ...page, tone: undefined }, 640 / w);
    const canvas = Object.assign(document.createElement('canvas'), { width: pw, height: ph }),
      pen = canvas.getContext('2d')!;
    this.choices.update((all) =>
      all.map((c) => {
        const out = new ImageData(new Uint8ClampedArray(data), pw, ph),
          gray = c.tone && toTone(data, pw, ph, c.tone);
        if (gray) for (let i = 0; i < gray.length; i++) out.data.fill(gray[i], i * 4, i * 4 + 3);
        pen.putImageData(out, 0, 0);
        return { ...c, url: canvas.toDataURL(), ink: gray ? inkCoverage(gray) : null };
      }),
    );
  }
  protected apply() {
    const pages = this.pages();
    if (!pages) return;
    this.store.setTone(
      pages.map((n) => this.store.pages()[n - 1].id),
      this.picked(),
    );
    this.box().nativeElement.close();
  }
}
