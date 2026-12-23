import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import type { Bitmap, PdfEngine } from '../../../core/engine/engine';
import { at, placeImage, uid, type Line, type LineEdit, type PageState } from '../../../core/engine/model';
import { readImage } from '../../../core/files';
import { PdfService, fetchAsset } from '../../../core/pdf.service';
import { comparePages, type Area, type PageDiff } from './page-diff';

const SCALE = 1.7;
const STRIPS = 96;
/** The sample letter fills only the upper part of its page, so only that part is shown. */
export const SHOWN = 0.52;
const STAMP = { x: 350, y: 338, w: 150, h: 54 };

interface Example {
  label: string;
  find: string;
  anchor: LineEdit['anchor'];
  line: Line | null;
}

/** The real editor working on a sample letter, with a graph of exactly which pixels each edit changes. */
@Component({ selector: 'app-live-demo', templateUrl: './live-demo.html', styleUrl: './live-demo.css' })
export class LiveDemo {
  private readonly pdf = inject(PdfService);
  private readonly pageCanvas = viewChild<ElementRef<HTMLCanvasElement>>('page');
  private readonly markCanvas = viewChild<ElementRef<HTMLCanvasElement>>('marks');

  protected readonly shape = `${595 / (842 * SHOWN)}`;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly examples = signal<Example[]>([
    { label: 'Visit date', find: 'Tuesday', anchor: 'left', line: null },
    { label: 'Total', find: '7,250.00', anchor: 'right', line: null },
    { label: 'Heading', find: 'Visit confirmation', anchor: 'left', line: null },
  ]);
  protected readonly chosen = signal(0);
  protected readonly edits = signal<Record<number, LineEdit>>({});
  protected readonly stamped = signal(false);
  protected readonly showMarks = signal(true);
  protected readonly diff = signal<PageDiff | null>(null);
  protected readonly probe = signal<number | null>(null);

  protected readonly current = computed(() => {
    const e = this.examples()[this.chosen()],
      edit = e.line ? this.edits()[e.line.id] : undefined;
    return { text: edit?.text ?? e.line?.text ?? '', bold: edit?.style.bold ?? e.line?.bold ?? false, red: !!edit?.style.color };
  });
  protected readonly touched = computed(() => this.stamped() || Object.keys(this.edits()).length > 0);
  protected readonly top = computed(() => Math.max(10, Math.ceil(Math.max(0, ...(this.diff()?.strips ?? [])) / 10) * 10));
  /** The graph's outline: how much changed, read from the top of the page to the bottom. */
  protected readonly area = computed(() => {
    const s = this.diff()?.strips ?? [],
      k = 100 / this.top();
    return `M0 0${s.map((v, i) => `H${(v * k).toFixed(2)}V${i + 1}`).join('')}H0Z`;
  });
  protected readonly probed = computed(() => {
    const i = this.probe(),
      s = this.diff()?.strips;
    return i === null || !s ? null : { at: ((i + 0.5) / STRIPS) * 100, value: s[i] };
  });
  protected readonly strips = STRIPS;

  private engine: PdfEngine | null = null;
  private base: PageState | null = null;
  private original: Bitmap | null = null;
  private stampId = '';
  private alive = true;
  private drawing = false;
  private again = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      if (this.engine && this.base) this.engine.close(this.base.src);
    });
    void this.start();
    effect(() => {
      this.edits();
      this.stamped();
      this.showMarks();
      if (this.state() === 'ready' && this.pageCanvas()) void this.draw();
    });
  }

  private async start() {
    try {
      const engine = await this.pdf.ready(),
        bytes = new Uint8Array(await fetchAsset('sample.pdf')),
        stamp = await drawStamp();
      if (!this.alive) return;
      this.engine = engine;
      this.base = engine.open(bytes).pages[0];
      engine.assets.set(stamp.id, stamp);
      this.stampId = stamp.id;
      this.original = await engine.render(this.base, SCALE);
      const lines = engine.info(this.base).lines;
      this.examples.update((all) => all.map((e) => ({ ...e, line: lines.find((l) => l.text.includes(e.find)) ?? null })));
      this.state.set('ready');
    } catch {
      if (this.alive) this.state.set('failed');
    }
  }

  // ---------- controls ----------
  protected change(part: { text?: string; bold?: boolean; red?: boolean }) {
    const e = this.examples()[this.chosen()],
      line = e.line;
    if (!line) return;
    const v = { ...this.current(), ...part },
      style: LineEdit['style'] = {};
    if (v.bold !== line.bold) style.bold = v.bold;
    if (v.red) style.color = [192, 38, 18];
    this.edits.update((all) => {
      const next = { ...all };
      if (v.text === line.text && !Object.keys(style).length) delete next[line.id];
      else next[line.id] = { text: v.text, style, anchor: e.anchor, fit: false };
      return next;
    });
  }
  protected reset() {
    this.edits.set({});
    this.stamped.set(false);
  }
  protected point(e: PointerEvent) {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    this.probe.set(Math.min(STRIPS - 1, Math.max(0, Math.floor(((e.clientY - box.top) / box.height) * STRIPS))));
  }

  // ---------- drawing ----------
  private async draw() {
    if (this.drawing) {
      this.again = true;
      return;
    }
    this.drawing = true;
    try {
      do {
        this.again = false;
        const engine = this.engine!,
          base = this.base!,
          { toView, lines, w } = engine.info(base),
          lineEdits = this.edits();
        const images = this.stamped()
          ? [{ id: 'stamp', assetId: this.stampId, m: placeImage(toView, STAMP.x, STAMP.y, STAMP.w, STAMP.h) }]
          : [];
        const now = await engine.render({ ...base, lines: lineEdits, images }, SCALE);
        if (!this.alive) return;
        // The edited area is the whole row of an edited line, plus the stamp's own box.
        const areas: Area[] = Object.keys(lineEdits).map((id) => {
          const l = lines[+id],
            y = at(toView, l.box[4], l.box[5])[1];
          return { x: 0, y: (y - l.h * 1.15) * SCALE, w: w * SCALE, h: l.h * 1.3 * SCALE };
        });
        if (images.length) areas.push({ x: STAMP.x * SCALE - 1, y: STAMP.y * SCALE - 1, w: STAMP.w * SCALE + 2, h: STAMP.h * SCALE + 2 });
        const d = comparePages(this.original!, now, areas, STRIPS, SHOWN);
        this.diff.set(d);
        this.paint(now, d);
        await new Promise(requestAnimationFrame);
      } while (this.again);
    } catch {
      if (this.alive && this.engine) this.state.set('failed');
    } finally {
      this.drawing = false;
    }
  }
  private paint(now: Bitmap, d: PageDiff) {
    const c = this.pageCanvas()?.nativeElement,
      m = this.markCanvas()?.nativeElement;
    if (!c || !m) return;
    const h = Math.round(now.h * SHOWN);
    c.width = m.width = now.w;
    c.height = m.height = h;
    c.getContext('2d')!.putImageData(new ImageData(now.data, now.w, now.h), 0, 0);
    if (!this.showMarks()) return;
    const tint = new ImageData(now.w, h);
    // New ink turns red. Where old ink was removed only a pale trace is left, so the new words stay readable.
    for (let i = 0; i < now.w * h; i++) {
      if (d.mask[i]) tint.data.set(now.data[i * 4 + 1] < 150 ? [208, 50, 26, 255] : [255, 214, 204, 255], i * 4);
    }
    m.getContext('2d')!.putImageData(tint, 0, 0);
  }
}

async function drawStamp() {
  const c = Object.assign(document.createElement('canvas'), { width: 450, height: 162 }),
    g = c.getContext('2d')!;
  g.strokeStyle = g.fillStyle = '#1c6b43';
  g.lineWidth = 9;
  g.lineJoin = 'round';
  g.strokeRect(8, 8, 434, 146);
  g.lineWidth = 15;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(48, 84);
  g.lineTo(76, 112);
  g.lineTo(126, 50);
  g.stroke();
  g.font = '700 58px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('Approved', 156, 84, 270);
  const blob = await new Promise<Blob | null>((done) => c.toBlob(done));
  if (!blob) throw new Error('stamp');
  return { ...(await readImage(new File([blob], 'stamp.png', { type: 'image/png' }))), id: uid() };
}
