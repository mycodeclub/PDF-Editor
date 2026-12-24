import { Component, ElementRef, computed, inject, input, output, signal, viewChildren } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import type { PageState } from '../../core/engine/model';
import { PdfCanvas } from '../../shared/pdf-canvas';
import { whenNear } from '../../shared/when-near';
import { caretAt, textRows, wordAt, type Row } from './text-rows';

/** A position in the text: a text node and an offset, ready for the browser's selection. */
export interface TextPoint {
  node: Node;
  offset: number;
}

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
    <div class="marks" aria-hidden="true">
      @for (m of marks(); track $index) {
        <i [style.transform]="m.css" [style.width.px]="m.w" [style.height.px]="m.h"></i>
      }
    </div>
    <div class="layer">
      @for (r of rows(); track $index; let i = $index) {
        <div #row [style.transform]="css(r, true)" [style.fontSize.px]="r.h / 1.2">{{ r.text + newline }}</div>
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

  /** Invisible text over the drawn text, in the file's reading order, so copying and screen readers work as usual. */
  protected readonly rows = computed<Row[]>(() =>
    this.near() ? textRows(this.page(), this.store.engine()!.info(this.page()), this.scale()) : [],
  );
  /** The visible highlight. Drawn from the PDF's letter positions, because the invisible text only roughly matches them. */
  protected readonly marks = signal<{ css: string; w: number; h: number }[]>([]);
  protected readonly newline = '\n'; // keeps the last word of one row apart from the first word of the next when copied
  private readonly near = whenNear();
  private readonly nodes = viewChildren<ElementRef<HTMLElement>>('row');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected css(r: Row, stretch: boolean, from = 0) {
    const k = stretch ? r.w / (long(r.text, r.h / 1.2) || 1) : 1;
    return `matrix(${[r.ux * k, r.uy * k, -r.uy, r.ux, r.x + r.ux * from, r.y + r.uy * from].map((n) => n.toFixed(4)).join(',')})`;
  }

  /** How far a height on screen is from this page. */
  distance(y: number): number {
    if (!this.rows().length) return Infinity;
    const b = this.host.getBoundingClientRect();
    return Math.max(0, b.top - y, y - b.bottom);
  }
  /** The text position nearest to a point on screen, or the word or row there. */
  pointAt(x: number, y: number, start: Node | null = null): TextPoint | null {
    const box = this.host.getBoundingClientRect(),
      rows = this.rows(),
      from = this.nodes().findIndex((n) => n.nativeElement.firstChild === start);
    const c = caretAt(rows, x - box.left, y - box.top, rows[from] ?? null);
    return c && this.point(c.row, c.offset);
  }
  unitAt(x: number, y: number, unit: 'word' | 'row'): [TextPoint, TextPoint] | null {
    const box = this.host.getBoundingClientRect(),
      c = caretAt(this.rows(), x - box.left, y - box.top);
    if (!c) return null;
    const { text } = this.rows()[c.row],
      [a, b] = unit === 'word' ? wordAt(text, c.offset) : [0, text.length];
    return [this.point(c.row, a), this.point(c.row, b)];
  }
  private point(row: number, offset: number): TextPoint {
    return { node: this.nodes()[row].nativeElement.firstChild!, offset };
  }

  /** Redraws the highlight for the part of the selection on this page. */
  mark(range: Range | null) {
    if (!range?.intersectsNode(this.host)) {
      if (this.marks().length) this.marks.set([]);
      return;
    }
    const rows = this.rows(),
      out: { css: string; w: number; h: number }[] = [];
    this.nodes().forEach(({ nativeElement: el }, i) => {
      if (!rows[i] || !range.intersectsNode(el)) return;
      const r = rows[i],
        end = r.text.length;
      const a = r.edges[el.contains(range.startContainer) ? Math.min(range.startOffset, end) : 0],
        b = r.edges[el.contains(range.endContainer) ? Math.min(range.endOffset, end) : end];
      if (b > a) out.push({ css: this.css(r, false, a), w: b - a, h: r.h });
    });
    this.marks.set(out);
  }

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
