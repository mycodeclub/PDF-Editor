import { caretAt, wordAt, type Row } from './text-rows';

const row = (x: number, y: number, text: string): Row => ({
  text,
  x,
  y,
  ux: 1,
  uy: 0,
  w: text.length * 10,
  h: 12,
  edges: Array.from({ length: text.length + 1 }, (_, i) => i * 10),
});

describe('caretAt', () => {
  const rows = [row(0, 0, 'a long first row'), row(0, 20, 'short'), row(0, 40, 'a long third row')];

  it('finds the closest gap between letters', () => {
    expect(caretAt(rows, 34, 6)).toEqual({ row: 0, offset: 3 });
    expect(caretAt(rows, 36, 6)).toEqual({ row: 0, offset: 4 });
  });
  it('stays on a short row when the pointer is past its end', () => expect(caretAt(rows, 150, 26)).toEqual({ row: 1, offset: 5 }));
  it('moves one row at a time through the gaps', () => {
    const seen = Array.from({ length: 52 }, (_, y) => caretAt(rows, 30, y)!.row);
    expect(seen.every((r, i) => !i || r - seen[i - 1] === 0 || r - seen[i - 1] === 1)).toBeTrue();
  });
  it('does not slip into the next column until the pointer is over it', () => {
    const columns = [row(0, 0, 'left one'), row(0, 60, 'left two'), row(200, 30, 'right side')];
    expect(caretAt(columns, 40, 36, columns[0])!.row).not.toBe(2);
    expect(caretAt(columns, 230, 36, columns[0])!.row).toBe(2);
  });
  it('returns nothing on a page without text', () => expect(caretAt([], 5, 5)).toBeNull());
});

describe('wordAt', () => {
  it('finds the whole word', () => expect(wordAt('waves don’t stop', 8)).toEqual([6, 11]));
  it('takes the word just before a space', () => expect(wordAt('waves add', 5)).toEqual([0, 5]));
});
