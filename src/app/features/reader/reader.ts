import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import type { PageState } from '../../core/engine/model';
import { toPng } from '../../core/files';
import { Icon } from '../../shared/icon';
import { PageReader, type Captured } from './page-reader';

interface Clip {
  image: Blob;
  url: string;
  w: number;
  h: number;
}

/** A scrolling PDF for reading, with tools to copy text and capture areas. Used on its own and beside the editor. */
@Component({
  selector: 'app-reader',
  imports: [PageReader, Icon],
  templateUrl: './reader.html',
  styleUrl: './reader.css',
  host: { '(document:selectionchange)': 'selected()' },
})
export class Reader {
  readonly pages = input.required<PageState[]>();
  /** True when the open document itself is being read, so taking something from it starts a new PDF. */
  readonly alone = input(false);

  protected readonly store = inject(DocumentStore);
  protected readonly capturing = signal(false);
  protected readonly zoom = signal(1);
  protected readonly text = signal('');
  protected readonly clip = signal<Clip | null>(null);
  protected readonly add = computed(() => (this.alone() ? 'Add to a new PDF' : 'Add to my PDF'));
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');
  private readonly room = signal(600);
  private readonly unit = computed(() => {
    const widest = Math.max(...this.pages().map((p) => this.store.engine()!.size(p).w));
    return (Math.min(this.room(), 860) / widest) * this.zoom();
  });
  protected readonly widths = computed(() => new Map(this.pages().map((p) => [p.id, this.store.engine()!.size(p).w * this.unit()])));

  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => this.drop());
    afterNextRender(() => {
      const el = this.list().nativeElement,
        watch = new ResizeObserver(() => this.room.set(el.clientWidth - (el.clientWidth < 700 ? 24 : 80)));
      watch.observe(el);
      destroy.onDestroy(() => watch.disconnect());
    });
  }

  protected zoomBy(k: number) {
    this.zoom.update((z) => Math.min(4, Math.max(0.5, Math.round(z * k * 100) / 100)));
  }
  protected mode(capture: boolean) {
    this.capturing.set(capture);
    this.drop();
    getSelection()?.removeAllRanges();
  }

  /** Follows the browser's own text selection, as long as it lies inside this reader. */
  protected selected() {
    const s = getSelection(),
      inside = !!s && !s.isCollapsed && this.list().nativeElement.contains(s.anchorNode);
    this.text.set(inside ? s.toString() : '');
  }
  protected async capture(c: Captured) {
    const engine = this.store.engine()!,
      scale = Math.min(300 / 72, 4000 / Math.max(c.page ? engine.size(c.page).w : 1, engine.size(c.page).h));
    const image = await toPng(await engine.render(c.page, scale), c.x * scale, c.y * scale, c.w * scale, c.h * scale);
    this.drop();
    this.clip.set({ image, url: URL.createObjectURL(image), w: c.w, h: c.h });
  }
  protected drop() {
    const c = this.clip();
    if (c) URL.revokeObjectURL(c.url);
    this.clip.set(null);
  }

  protected async copy() {
    const c = this.clip();
    try {
      if (c) await navigator.clipboard.write([new ClipboardItem({ 'image/png': c.image })]);
      else await navigator.clipboard.writeText(this.text());
      this.store.say('Copied. You can paste it into any app.');
      this.drop();
    } catch {
      this.store.say('This browser didn’t allow copying. Try selecting again, then press Ctrl+C.', 'error');
    }
  }
  protected async take() {
    const c = this.clip(),
      text = this.text();
    if (this.alone()) this.store.startNotes();
    if (c) await this.store.addClipImage(c.image, c.w, c.h);
    else await this.store.addClipText(text);
    getSelection()?.removeAllRanges();
    this.drop();
    if (this.store.notice()?.tone !== 'error') this.store.say('Added to your PDF.');
  }
}
