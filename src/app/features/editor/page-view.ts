import { Component, computed, inject, input, resource } from '@angular/core';
import { DocumentStore, type Selection } from '../../core/document.store';
import { at, inv, mul, type Line, type Matrix, type PageState, type TextItem } from '../../core/engine/model';
import { whenNear } from '../../shared/when-near';
import { PdfCanvas } from '../../shared/pdf-canvas';

interface Handle {
  key: string;
  kind: Selection['kind'];
  id: number | string;
  label: string;
  w: number;
  h: number;
  css: string;
  edited: boolean;
  locked: boolean;
  movable: boolean;
}

const LOCKED: Record<string, string> = {
  complex:
    'Hindi, Arabic and similar scripts can’t be edited yet, because their letters join and reorder. You can delete the page or place an image over the text.',
  nested: 'This text sits inside a grouped graphic, so it can’t be edited here.',
  scan: 'This is a scanned page. The words are part of a picture, so there is no text to edit.',
  nomap: 'This PDF doesn’t say which letters it uses here, so the text can’t be edited.',
};

/** One page with clickable areas laid over its text and pictures. */
@Component({
  selector: 'app-page-view',
  imports: [PdfCanvas],
  templateUrl: './page-view.html',
  styleUrl: './page-view.css',
  host: { '[style.width.px]': 'width()', '[style.height.px]': 'size().h * scale()' },
})
export class PageView {
  readonly page = input.required<PageState>();
  readonly number = input.required<number>();
  readonly width = input.required<number>();

  protected readonly store = inject(DocumentStore);
  protected readonly size = computed(() => this.store.engine()!.size(this.page()));
  protected readonly scale = computed(() => this.width() / this.size().w);
  private readonly info = computed(() => this.store.engine()!.info(this.page()));
  private readonly sizes = resource({
    params: () => this.page(),
    loader: async ({ params: p }) =>
      new Map(await Promise.all(p.texts.map(async (t) => [t.id, await this.store.engine()!.measure(p, t)] as const))),
  });
  private drag: { x: number; y: number; m: Matrix; size: number; wrap?: number; mode: 'move' | 'resize'; h: Handle } | null = null;

  private readonly near = whenNear();
  protected readonly handles = computed<Handle[]>(() => {
    if (!this.near()) return [];
    const p = this.page(),
      { lines, images, toView } = this.info(),
      k = this.scale();
    const css = (m: Matrix) => {
      const v = mul(m, toView).map((n) => n * k);
      return `matrix(${v.map((n) => n.toFixed(4)).join(',')})`;
    };
    // Boxes are drawn in screen pixels, then turned to follow the text.
    const box = (m: Matrix) => {
      const c = 1 / k;
      return css([m[0] * c, m[1] * c, m[2] * c, m[3] * c, m[4], m[5]]);
    };
    const sizes = this.sizes.hasValue() ? this.sizes.value() : null;
    return [
      ...images
        .filter((i) => !p.removedImages.includes(i.idx))
        .map((i) => {
          const w = Math.hypot(i.m[0], i.m[1]),
            h = Math.hypot(i.m[2], i.m[3]);
          return {
            key: `p${i.idx}`,
            kind: 'photo' as const,
            id: i.idx,
            label: 'Picture in the PDF',
            w: w * k,
            h: h * k,
            css: box([i.m[0] / w, i.m[1] / w, i.m[2] / h, i.m[3] / h, i.m[4], i.m[5]]),
            edited: false,
            locked: false,
            movable: false,
          };
        }),
      ...lines
        .filter((l) => p.lines[l.id]?.text !== '')
        .map((l: Line) => ({
          key: `l${l.id}`,
          kind: 'line' as const,
          id: l.id,
          label: p.lines[l.id]?.text ?? l.text,
          w: l.w * k,
          h: l.h * k,
          css: box(l.box),
          edited: !!p.lines[l.id],
          locked: !!l.locked,
          movable: false,
        })),
      ...p.images.map((i) => {
        const w = Math.hypot(i.m[0], i.m[1]),
          h = Math.hypot(i.m[2], i.m[3]);
        return {
          key: i.id,
          kind: 'image' as const,
          id: i.id,
          label: 'Your image',
          w: w * k,
          h: h * k,
          css: box([i.m[0] / w, i.m[1] / w, i.m[2] / h, i.m[3] / h, i.m[4], i.m[5]]),
          edited: false,
          locked: false,
          movable: true,
        };
      }),
      ...p.texts.map((t) => {
        const s = sizes?.get(t.id) ?? { w: t.size * 4, h: t.size * 1.2 },
          [x, y] = at(t.m, 0, t.size - s.h);
        return {
          key: t.id,
          kind: 'text' as const,
          id: t.id,
          label: t.text,
          w: s.w * k,
          h: s.h * k,
          css: box([t.m[0], t.m[1], t.m[2], t.m[3], x, y]),
          edited: false,
          locked: false,
          movable: true,
        };
      }),
    ];
  });

  protected isSelected(h: Handle) {
    const s = this.store.selection();
    return !!s && s.page === this.page().id && s.kind === h.kind && s.id === h.id;
  }
  protected pick(h: Handle) {
    if (h.locked) {
      const line = this.info().lines.find((l) => l.id === h.id);
      this.store.say(LOCKED[line?.locked ?? ''] ?? '');
      return;
    }
    this.store.select({ kind: h.kind, page: this.page().id, id: h.id } as Selection);
  }

  // ---------- moving and resizing added items ----------
  protected press(e: PointerEvent, h: Handle, mode: 'move' | 'resize') {
    if (!h.movable || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.isSelected(h)) this.pick(h);
    const item = this.item(h);
    if (!item) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    this.drag = {
      x: e.clientX,
      y: e.clientY,
      m: item.m,
      size: 'size' in item ? item.size : 0,
      wrap: 'wrap' in item ? item.wrap : undefined,
      mode,
      h,
    };
  }
  protected dragTo(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    const dx = (e.clientX - d.x) / this.scale(),
      dy = (e.clientY - d.y) / this.scale();
    if (d.mode === 'move') this.shift(d.h, d.m, dx, dy);
    else this.resize(d, dx);
  }
  protected release() {
    this.drag = null;
  }

  protected nudge(e: KeyboardEvent, h: Handle) {
    const step = e.shiftKey ? 10 : 1;
    const by = (
      { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>
    )[e.key];
    const item = this.item(h);
    if (!by || !h.movable || !item) return;
    e.preventDefault();
    this.shift(h, item.m, ...by);
  }
  private item(h: Handle) {
    return h.kind === 'image' ? this.page().images.find((i) => i.id === h.id) : this.page().texts.find((t) => t.id === h.id);
  }
  private shift(h: Handle, m: Matrix, dx: number, dy: number) {
    const back = inv(this.info().toView),
      x = back[0] * dx + back[2] * dy,
      y = back[1] * dx + back[3] * dy;
    this.change(h, { m: [m[0], m[1], m[2], m[3], m[4] + x, m[5] + y] });
  }
  private resize(d: NonNullable<typeof this.drag>, dx: number) {
    const k = Math.max(0.05, 1 + dx / (d.h.w / this.scale())),
      m = d.m;
    // Wrapped text gets a wider or narrower column; other text gets bigger or smaller.
    if (d.wrap) this.change(d.h, { wrap: Math.max(30, d.wrap + dx) });
    else if (d.h.kind === 'text') this.change(d.h, { size: Math.min(400, Math.max(4, Math.round(d.size * k * 2) / 2)) });
    else {
      // keep the top left corner still and the proportions unchanged
      const [x, y] = at(m, 0, 1);
      this.change(d.h, { m: [m[0] * k, m[1] * k, m[2] * k, m[3] * k, x - m[2] * k, y - m[3] * k] });
    }
  }
  private change(h: Handle, c: Partial<TextItem>) {
    if (h.kind === 'text') this.store.editText(this.page().id, h.id as string, c);
    else if (c.m) this.store.editImage(this.page().id, h.id as string, { m: c.m });
  }
}
