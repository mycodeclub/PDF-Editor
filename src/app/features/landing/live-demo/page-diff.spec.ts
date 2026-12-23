import { comparePages } from './page-diff';

const page = (w: number, h: number, dots: [number, number][] = []) => {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [x, y] of dots) data[(y * w + x) * 4] = 0;
  return { data, w, h };
};

describe('comparePages', () => {
  it('finds nothing when the pages are the same', () => {
    const d = comparePages(page(10, 10), page(10, 10), [], 5);
    expect([d.changed, d.outside, Math.max(...d.strips)]).toEqual([0, 0, 0]);
  });
  it('separates changes inside the edit from changes outside it', () => {
    const d = comparePages(
      page(10, 10),
      page(10, 10, [
        [2, 2],
        [9, 9],
      ]),
      [{ x: 0, y: 0, w: 10, h: 4 }],
      5,
    );
    expect(d.changed).toBe(2);
    expect(d.outside).toBe(1);
    expect(d.strips).toEqual([0, 5, 0, 0, 5]);
  });
  it('charts only the part of the page that is shown, but counts all of it', () => {
    const d = comparePages(page(10, 10), page(10, 10, [[1, 9]]), [], 5, 0.5);
    expect(d.strips).toEqual([0, 0, 0, 0, 0]);
    expect(d.changed).toBe(1);
  });
});
