import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import type { PageState } from '../../core/engine/model';
import { toPng } from '../../core/files';
import { Icon } from '../../shared/icon';
import { PageReader, type Captured, type TextPoint } from './page-reader';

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
  host: {
    '(document:selectionchange)': 'selected()',
    '(document:mousemove)': 'drag($event)',
    '(document:mouseup)': 'release()',
  },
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
    // Letters move when the zoom or the space changes, so the highlight has to follow.
    afterRenderEffect(() => {
      this.widths();
      untracked(() => this.selected());
    });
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

  // ---------- selecting text ----------
  /** Follows the browser's selection, however it was made: by dragging here, by touch, or with the keyboard. */
  protected selected() {
    const s = getSelection(),
      inside = !!s && !s.isCollapsed && this.list().nativeElement.contains(s.anchorNode),
      range = inside ? s.getRangeAt(0) : null;
    for (const v of this.views()) v.mark(range);
    if (!this.dragging()) this.text.set(inside ? s.toString() : '');
  }

  /**
   * Browsers pick the text under the pointer, which makes the selection leap in the gaps between rows.
   * With a mouse, the nearest letter is worked out here instead. Touch keeps the phone's own handles.
   */
  protected press(e: MouseEvent) {
    if (this.capturing() || e.button !== 0) return;
    const el = this.list().nativeElement;
    if (e.clientX - el.getBoundingClientRect().left > el.clientWidth) return; // the scroll bar
    const view = this.viewAt(e.clientY),
      s = getSelection();
    if (!view || !s) return;
    e.preventDefault();
    if (e.detail > 1) {
      const unit = view.unitAt(e.clientX, e.clientY, e.detail === 2 ? 'word' : 'row');
      if (unit) s.setBaseAndExtent(unit[0].node, unit[0].offset, unit[1].node, unit[1].offset);
      return;
    }
    const at = view.pointAt(e.clientX, e.clientY);
    if (!at) return;
    if (e.shiftKey && s.anchorNode && el.contains(s.anchorNode)) this.from = { node: s.anchorNode, offset: s.anchorOffset };
    else {
      this.from = at;
      s.removeAllRanges();
    }
    this.to = { x: e.clientX, y: e.clientY };
    this.began = this.to;
    if (e.shiftKey) this.extend();
  }
  protected drag(e: MouseEvent) {
    if (!this.from) return;
    this.to = { x: e.clientX, y: e.clientY };
    if (this.dragging()) return;
    if (Math.hypot(this.to.x - this.began.x, this.to.y - this.began.y) < 3) return;
    this.dragging.set(true);
    const step = () => {
      if (!this.from) return;
      const el = this.list().nativeElement,
        box = el.getBoundingClientRect(),
        over = Math.min(0, this.to.y - box.top - 40) + Math.max(0, this.to.y - box.bottom + 40);
      if (over) el.scrollTop += Math.max(-24, Math.min(24, over * 0.35)); // keep going past the edge
      this.extend();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  protected release() {
    if (!this.from) return;
    if (this.dragging()) this.extend();
    this.from = null;
    this.dragging.set(false);
    this.selected();
  }
  private extend() {
    const at = this.viewAt(this.to.y)?.pointAt(this.to.x, this.to.y, this.from!.node),
      s = getSelection()!;
    if (!at || (s.focusNode === at.node && s.focusOffset === at.offset && !s.isCollapsed)) return;
    s.setBaseAndExtent(this.from!.node, this.from!.offset, at.node, at.offset);
  }
  /** The page at a height on screen, or the closest one with text. */
  private viewAt(y: number): PageReader | null {
    let best: PageReader | null = null,
      least = Infinity;
    for (const v of this.views()) {
      const gap = v.distance(y);
      if (gap < least) {
        least = gap;
        best = v;
      }
    }
    return best;
  }
  private readonly views = viewChildren(PageReader);
  protected readonly dragging = signal(false);
  private from: TextPoint | null = null;
  private to = { x: 0, y: 0 };
  private began = { x: 0, y: 0 };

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
