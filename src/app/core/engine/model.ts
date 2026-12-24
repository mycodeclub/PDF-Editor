/** Everything the user has done, as plain data. The original bytes are never touched, so undo is just an older snapshot. */
export type Matrix = [number, number, number, number, number, number];
export type RGB = [number, number, number];
import type { Tone } from './tone';
export type Family = 'sans' | 'serif' | 'mono';

/** Only the properties the user changed; anything missing keeps the look of the original text. */
export interface StyleChange {
  family?: Family;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  color?: RGB;
}

export interface LineEdit {
  text: string;
  style: StyleChange;
  anchor: 'left' | 'center' | 'right';
  fit: boolean;
}

export interface TextItem {
  id: string;
  m: Matrix;
  text: string;
  family: Family;
  bold: boolean;
  italic: boolean;
  size: number;
  color: RGB;
  /** Longest row, in points. Text breaks on to a new row when it gets there. */
  wrap?: number;
}
export interface ImageItem {
  id: string;
  assetId: string;
  m: Matrix;
}

export interface PageState {
  id: string;
  src: string;
  index: number;
  rot: 0 | 1 | 2 | 3;
  lines: Record<number, LineEdit>;
  texts: TextItem[];
  images: ImageItem[];
  removedImages: number[];
  /** Black-and-white conversion. The page itself stays in colour until it is saved or printed. */
  tone?: Tone;
}

/** One drawn letter. A joined letter such as "ffi" is one PageChar whose `draw` is the single joined glyph. */
export interface PageChar {
  ch: string;
  draw?: string;
  x: number;
  y: number;
  adv: number;
  obj: number;
  virtual: boolean;
}
export interface Line {
  id: number;
  /** Position in the file's own reading order. */
  order: number;
  chars: PageChar[];
  text: string;
  box: Matrix;
  w: number;
  h: number;
  size: number;
  color: RGB;
  bold: boolean;
  italic: boolean;
  family: Family;
  fontName: string;
  locked: string | null;
}
export interface PageInfo {
  w: number;
  h: number;
  toView: Matrix;
  lines: Line[];
  images: { idx: number; m: Matrix }[];
}

export const mul = (p: Matrix, q: Matrix): Matrix => [
  // apply p, then q
  p[0] * q[0] + p[1] * q[2],
  p[0] * q[1] + p[1] * q[3],
  p[2] * q[0] + p[3] * q[2],
  p[2] * q[1] + p[3] * q[3],
  p[4] * q[0] + p[5] * q[2] + q[4],
  p[4] * q[1] + p[5] * q[3] + q[5],
];
export const inv = (m: Matrix): Matrix => {
  const d = m[0] * m[3] - m[1] * m[2];
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const at = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
let n = 0;
export const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

/** Places a picture upright on the page as seen on screen, given its box in points from the top left. */
export const placeImage = (toView: Matrix, x: number, y: number, w: number, h: number): Matrix => mul([w, 0, 0, -h, x, y + h], inv(toView));

/** The file needs a password to open it, or its owner's password to change it. */
export class PasswordNeeded extends Error {
  constructor(public reason: 'open' | 'owner') {
    super('password');
  }
}
