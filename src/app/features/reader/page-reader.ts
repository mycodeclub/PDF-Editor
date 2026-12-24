import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import { at, mul, type Matrix, type PageState } from '../../core/engine/model';
import { PdfCanvas } from '../../shared/pdf-canvas';

export interface Captured {
  page: PageState;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One page for reading: its text can be selected like on a web page, or any area can be captured as a picture. */
@Component({
  selector: 'app-page-reader',
  imports: [PdfCanvas],
  template: `
    <app-pdf-canvas [page]="page()" [width]="width()" />
    <div class="layer">
      @for (r of rows(); track $index) {
        <div [style.transform]="r.css" [style.fontSize.px]="r.size">{{ r.text }}</div>
      }
    </div>
    @if (capturing()) {
      <div class="catch" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up()" (pointercancel)="box.set(null)">
        @if (box(); as b) {
          <i [style.left.px]="b.x" [style.top.px]="b.y" [style.width.px]="b.w" [style.height.px]="b.h"></i>
        }
      </div>
    }
  `,
  styleUrl: './page-reader.css',
  host: { '[style.width.px]': 'width()', '[style.height.px]': 'size().h * scale()', '[attr.data-id]': 'page().id' },
})
export class PageReader {
  readonly page = input.required<PageState>();
  readonly width = input.required<number>();
  readonly capturing = input(false);
  readonly captured = output<Captured>();

  private readonly store = inject(DocumentStore);
  protected readonly size = computed(() => this.store.engine()!.size(this.page()));
  protected readonly scale = computed(() => this.width() / this.size().w);
  protected readonly box = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  private from = { x: 0, y: 0 };

  /** Invisible text laid exactly over the drawn text, in the file's reading order, so the browser's own selection works. */
  protected readonly rows = computed(() => {
    const p = this.page(),
      k = this.scale(),
      { lines, toView } = this.store.engine()!.info(p);
    const css = (m: Matrix, stretch: number) => {
      const v = mul([(m[0] * stretch) / k, (m[1] * stretch) / k, m[2] / k, m[3] / k, m[4], m[5]], toView).map((n) => n * k);
      return `matrix(${v.map((n) => n.toFixed(4)).join(',')})`;
    };
    const old = [...lines]
      .sort((a, b) => a.order - b.order)
      .map((l) => {
        const text = p.lines[l.id]?.text ?? l.text,
          size = (l.h / 1.2) * k,
          b = l.box,
          [x, y] = at(b, 0, l.h);
        return { text, size, css: css([b[0], b[1], -b[2], -b[3], x, y], (l.w * k) / (long(text, size) || 1)) };
      });
    const added = p.texts.map((t) => ({
      text: t.text,
      size: t.size * k,
      css: css([t.m[0], t.m[1], -t.m[2], -t.m[3], ...at(t.m, 0, t.size)], 1),
    }));
    // The line break is what keeps the last word of one row apart from the first word of the next when copied.
    return [...old, ...added].filter((r) => r.text).map((r) => ({ ...r, text: `${r.text}\n` }));
  });

  protected down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as Element,
      r = el.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    this.from = { x: e.clientX - r.left, y: e.clientY - r.top };
    this.box.set({ ...this.from, w: 0, h: 0 });
  }
  protected move(e: PointerEvent) {
    if (!this.box()) return;
    const r = (e.currentTarget as Element).getBoundingClientRect();
    const x = Math.min(r.width, Math.max(0, e.clientX - r.left)),
      y = Math.min(r.height, Math.max(0, e.clientY - r.top));
    this.box.set({ x: Math.min(x, this.from.x), y: Math.min(y, this.from.y), w: Math.abs(x - this.from.x), h: Math.abs(y - this.from.y) });
  }
  protected up() {
    const b = this.box(),
      k = this.scale();
    this.box.set(null);
    if (b && b.w > 8 && b.h > 8) this.captured.emit({ page: this.page(), x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k });
  }
}

const pen = document.createElement('canvas').getContext('2d')!;
function long(text: string, size: number) {
  pen.font = `${size}px sans-serif`;
  return pen.measureText(text).width;
}
