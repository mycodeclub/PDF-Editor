import { inkCoverage, packBits, toTone } from './tone';

type Color = [number, number, number];
/** A page with one colour, then boxes painted on top. */
const draw = (w: number, h: number, paper: Color, ...boxes: [number, number, number, number, Color][]) => {
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [x, y, bw, bh, c] of [[0, 0, w, h, paper] as const, ...boxes])
    for (let j = y; j < y + bh; j++) for (let i = x; i < x + bw; i++) px.set(c, (j * w + i) * 4);
  return px;
};
const WHITE: Color = [255, 255, 255],
  BLACK: Color = [0, 0, 0],
  NAVY: Color = [18, 58, 122],
  YELLOW: Color = [255, 241, 122];

describe('toTone', () => {
  const at = (g: Uint8Array, x: number, y: number) => g[y * 200 + x];

  it('keeps brightness in plain gray', () => {
    const g = toTone(draw(200, 200, WHITE, [50, 50, 20, 20, [255, 255, 0]]), 200, 200, 'gray');
    expect(at(g, 60, 60)).toBe(226);
  });
  it('turns a dark page with pale text into white paper with dark text', () => {
    const g = toTone(draw(200, 200, NAVY, [50, 50, 30, 3, WHITE]), 200, 200, 'clear');
    expect(at(g, 10, 10)).toBe(255);
    expect(at(g, 60, 51)).toBeLessThan(60);
  });
  it('keeps yellow text readable', () => {
    const g = toTone(draw(200, 200, WHITE, [50, 50, 30, 2, [255, 230, 0]]), 200, 200, 'clear');
    expect(at(g, 60, 50)).toBeLessThan(110);
  });
  for (const tone of ['clear', 'mono'] as const) {
    it(`keeps words under a highlighter readable (${tone})`, () => {
      const g = toTone(draw(200, 200, WHITE, [40, 50, 20, 4, YELLOW], [45, 51, 10, 2, BLACK]), 200, 200, tone);
      expect(at(g, 42, 52) - at(g, 50, 52)).toBeGreaterThan(150);
    });
    it(`keeps white letters on a dark title (${tone})`, () => {
      const g = toTone(draw(200, 200, WHITE, [0, 0, 200, 60, NAVY], [40, 20, 4, 14, WHITE]), 200, 200, tone);
      expect(at(g, 60, 30) - at(g, 41, 27)).toBeGreaterThan(120);
    });
  }
  it('does not mistake a long line for background', () => {
    const g = toTone(draw(200, 200, WHITE, [10, 100, 180, 3, [22, 163, 74]]), 200, 200, 'clear');
    expect(at(g, 100, 101)).toBeLessThan(90);
  });
  it('uses far less ink on dark pages', () => {
    const px = draw(200, 200, NAVY, [50, 50, 30, 3, WHITE]);
    expect(inkCoverage(toTone(px, 200, 200, 'clear'))).toBeLessThan(inkCoverage(toTone(px, 200, 200, 'gray')) / 10);
  });
});

describe('packBits', () => {
  it('puts eight pixels in a byte and pads each row', () => {
    const row = [255, 0, 255, 0, 0, 0, 0, 0, 255, 0];
    expect([...packBits(new Uint8Array([...row, ...row]), 10, 2)]).toEqual([0xa0, 0x80, 0xa0, 0x80]);
  });
});
