import type { Asset, Bitmap } from './engine/engine';
import { uid } from './engine/model';

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImage = (f: File) => f.type.startsWith('image/');
export const readBytes = async (f: Blob) => new Uint8Array(await f.arrayBuffer());

/** Keeps PNG and upright JPEG files byte for byte; anything else is converted to PNG on the device. */
export async function readImage(file: File): Promise<Asset> {
  const bytes = await readBytes(file);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`"${file.name}" is not an image this browser can open.`);
  }
  const { width: w, height: h } = bitmap;
  const kind = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' && jpegOrientation(bytes) === 1 ? 'jpeg' : null;
  if (kind) {
    bitmap.close();
    return { id: uid(), bytes, kind, w, h };
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpeg = file.type === 'image/jpeg';
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, jpeg ? 'image/jpeg' : 'image/png', 0.95));
  if (!blob) throw new Error(`"${file.name}" is too large to convert on this device.`);
  return { id: uid(), bytes: await readBytes(blob), kind: jpeg ? 'jpeg' : 'png', w, h };
}

/** Phone photos are often stored sideways with a rotation flag that PDF readers ignore. */
export function jpegOrientation(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 2; i + 4 < b.length && b[i] === 0xff; i += 2 + v.getUint16(i + 2)) {
    if (b[i + 1] !== 0xe1 || v.getUint32(i + 4) !== 0x45786966) continue;
    const t = i + 10,
      le = v.getUint16(t) === 0x4949,
      dir = t + v.getUint32(t + 4, le);
    for (let k = 0, n = v.getUint16(dir, le); k < n; k++) {
      if (v.getUint16(dir + 2 + k * 12, le) === 0x0112) return v.getUint16(dir + 10 + k * 12, le);
    }
  }
  return 1;
}

export function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function toJpeg(page: Bitmap): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = page.w;
  canvas.height = page.h;
  canvas.getContext('2d')!.putImageData(new ImageData(page.data, page.w, page.h), 0, 0);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  if (!blob) throw new Error('This page is too large to print on this device. Save the PDF and print the saved file.');
  return blob;
}

/** Packs gray pixels as a JPEG, for pages with photos. */
export async function grayJpeg(gray: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0; i < gray.length; i++) {
    data.fill(gray[i], i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  return readBytes(await toJpeg({ data, w, h }));
}

/** Copied PDF text comes one row at a time. Joins the rows back into sentences, but keeps list items apart. */
export function tidyText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((r) => r.trim())
    .filter(Boolean)
    .reduce((all, row) => {
      if (!all) return row;
      if (/^([•◦▪‣–*-]|\d{1,2}[.)])\s/.test(row)) return `${all}\n${row}`;
      return /[a-z]-$/.test(all) && /^[a-z]/.test(row) ? all.slice(0, -1) + row : `${all} ${row}`;
    }, '');
}

/** Reads "1, 3-5" as page numbers from 1 to `count`. Returns null if any part makes no sense. */
export function parsePages(text: string, count: number): number[] | null {
  const pages = new Set<number>();
  for (const part of text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part);
    if (!m) return null;
    const from = +m[1],
      to = +(m[2] ?? m[1]);
    if (from < 1 || to > count || from > to) return null;
    for (let i = from; i <= to; i++) pages.add(i);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

/** Cuts a box out of a drawn page. */
export async function toPng(page: Bitmap, x: number, y: number, w: number, h: number): Promise<Blob> {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
  canvas.getContext('2d')!.putImageData(new ImageData(page.data, page.w, page.h), -Math.round(x), -Math.round(y));
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
  if (!blob) throw new Error('This area could not be captured.');
  return blob;
}
