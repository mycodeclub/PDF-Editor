import type { LineEdit, PageInfo, PageState } from '../../core/engine/model';
import { at } from '../../core/engine/model';

/** One row of text on screen. Lengths are in screen pixels, measured from the row's top left corner. */
export interface Row {
  text: string;
  x: number;
  y: number;
  /** Direction the text runs in, as a unit vector. Rows are only turned when the PDF turns them. */
  ux: number;
  uy: number;
  w: number;
  h: number;
  /** Where each letter starts, with the end of the last one added, taken from the PDF itself. */
  edges: number[];
}
export interface Caret {
  row: number;
  offset: number;
}

export function textRows(page: PageState, { lines, toView }: PageInfo, k: number): Row[] {
  const turn = (a: number, b: number) => [toView[0] * a + toView[2] * b, toView[1] * a + toView[3] * b];
  const old = [...lines]
    .sort((a, b) => a.order - b.order)
    .map((l): Row => {
      const edit: LineEdit | undefined = page.lines[l.id],
        text = edit?.text ?? l.text;
      const [x, y] = at(toView, ...at(l.box, 0, l.h)),
        [ux, uy] = turn(l.box[0], l.box[1]);
      const first = l.chars[0],
        edges: number[] = [];
      if (edit) for (let i = 0; i <= text.length; i++) edges.push((i / (text.length || 1)) * l.w * k);
      else {
        for (const c of l.chars) {
          const from = (c.x - first.x) * l.box[0] + (c.y - first.y) * l.box[1];
          for (let i = 0; i < c.ch.length; i++) edges.push((from + (c.adv * i) / c.ch.length) * k); // joined letters share one shape
        }
        edges.push(l.w * k);
      }
      return { text, x: x * k, y: y * k, ux, uy, w: l.w * k, h: l.h * k, edges };
    });
  const added = page.texts.map((t): Row => {
    const [x, y] = at(toView, ...at(t.m, 0, t.size)),
      [ux, uy] = turn(t.m[0], t.m[1]),
      w = (t.wrap ?? t.text.length * t.size * 0.5) * k;
    return {
      text: t.text,
      x: x * k,
      y: y * k,
      ux,
      uy,
      w,
      h: t.size * 1.2 * k,
      edges: Array.from({ length: t.text.length + 1 }, (_, i) => (i / (t.text.length || 1)) * w),
    };
  });
  return [...old, ...added].filter((r) => r.text);
}

/**
 * Finds the gap between letters closest to a point. Between two rows the nearer one wins, so the selection never leaps.
 * While dragging, `start` is the row where the drag began: other columns only count once the pointer is really over them.
 */
export function caretAt(rows: Row[], x: number, y: number, start: Row | null = null): Caret | null {
  let best = Infinity,
    caret: Caret | null = null;
  rows.forEach((r, row) => {
    const dx = x - r.x,
      dy = y - r.y,
      along = dx * r.ux + dy * r.uy,
      down = -dx * r.uy + dy * r.ux;
    const side = Math.max(0, -along, along - r.w),
      over = Math.max(0, -down, down - r.h);
    const otherColumn = start && start !== r && side > 0 && (r.x >= start.x + start.w || r.x + r.w <= start.x);
    // Up and down matters far more than sideways: past the end of a short row still means that row.
    const cost = over * 60 + side + (otherColumn ? 1e6 : 0) + Math.abs(down - r.h / 2) * 0.01;
    if (cost >= best) return;
    best = cost;
    caret = { row, offset: nearestEdge(r.edges, along) };
  });
  return caret;
}

function nearestEdge(edges: number[], x: number): number {
  let lo = 0,
    hi = edges.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (edges[mid] <= x) lo = mid;
    else hi = mid;
  }
  return x - edges[lo] < edges[hi] - x ? lo : hi;
}

/** Start and end of the word around a position. */
export function wordAt(text: string, offset: number): [number, number] {
  const part = /[\p{L}\p{M}\p{N}'’_-]/u,
    near = part.test(text[offset] ?? '') ? offset : Math.max(0, offset - 1);
  let from = near,
    to = near + 1;
  if (!part.test(text[near] ?? '')) return [near, Math.min(text.length, near + 1)];
  while (from > 0 && part.test(text[from - 1])) from--;
  while (to < text.length && part.test(text[to])) to++;
  return [from, to];
}
