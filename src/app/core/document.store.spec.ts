import { TestBed } from '@angular/core/testing';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { DocumentStore } from './document.store';
import type { PdfEngine } from './engine/engine';
import type { LineEdit } from './engine/model';

/** Runs against the real PDF engine, because that is where mistakes would hurt. */
describe('DocumentStore', () => {
  let store: DocumentStore;
  let engine: PdfEngine;

  const pdf = async (...lines: string[]) => {
    const doc = await PDFDocument.create(),
      font = await doc.embedFont(StandardFonts.Helvetica);
    for (const l of lines) doc.addPage([300, 200]).drawText(l, { x: 20, y: 100, size: 16, font });
    return new File([(await doc.save()) as BlobPart], 'test.pdf', { type: 'application/pdf' });
  };
  const edit = (text: string): LineEdit => ({ text, style: {}, anchor: 'left', fit: false });
  const words = (i: number) => engine.info(store.pages()[i]).lines.map((l) => l.text);
  /** Builds the finished file, opens it again and returns the text of every page. */
  const roundTrip = async () => {
    const { bytes, checks } = await engine.export(store.pages(), store.pages()[0].src);
    expect(checks.every((c) => c.ok))
      .withContext('finished pages match the preview')
      .toBeTrue();
    return engine.open(bytes).pages.map((p) =>
      engine
        .info(p)
        .lines.map((l) => l.text)
        .join('|'),
    );
  };

  beforeEach(async () => {
    store = TestBed.inject(DocumentStore);
    await store.open(await pdf('First page', 'Second page'));
    engine = store.engine()!;
  });

  it('opens a file and reads its text', () => {
    expect(store.pages().length).toBe(2);
    expect(words(0)).toEqual(['First page']);
  });
  it('replaces the old text in the saved file', async () => {
    store.editLine(store.pages()[0].id, 0, edit('Changed page'));
    expect(await roundTrip()).toEqual(['Changed page', 'Second page']);
  });
  it('deletes a line', async () => {
    store.select({ kind: 'line', page: store.pages()[0].id, id: 0 });
    store.removeSelected();
    expect(await roundTrip()).toEqual(['', 'Second page']);
  });
  it('adds text', async () => {
    store.addText(store.pages()[1].id, 20, 40);
    expect((await roundTrip())[1]).toContain('New text');
  });
  it('reorders, copies, inserts and removes pages', async () => {
    store.move(1, 0);
    store.duplicate(store.pages()[0].id);
    await store.insertPdf(await pdf('Inserted'), 1);
    store.addBlank(4);
    expect(await roundTrip()).toEqual(['Second page', 'Inserted', 'Second page', 'First page', '']);
    store.removePage(store.pages()[0].id);
    expect((await roundTrip())[0]).toBe('Inserted');
  });
  it('keeps the last page', () => {
    store.removePage(store.pages()[1].id);
    store.removePage(store.pages()[0].id);
    expect(store.pages().length).toBe(1);
  });
  it('swaps width and height when a page is turned', () => {
    store.rotate(store.pages()[0].id);
    expect(engine.size(store.pages()[0])).toEqual({ w: 200, h: 300 });
  });
  it('undoes an edit', () => {
    store.editLine(store.pages()[0].id, 0, edit('Oops'));
    store.undo();
    expect(store.pages()[0].lines).toEqual({});
  });
  it('keeps the open document when another file cannot be read', async () => {
    const ok = await store.open(new File(['not a pdf'], 'bad.pdf'));
    expect(ok).toBeFalse();
    expect(store.notice()?.tone).toBe('error');
    expect(words(0)).toEqual(['First page']);
  });
  it('adds a picture and saves it', async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 20 });
    c.getContext('2d')!.fillRect(0, 0, 40, 20);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!)));
    await store.addImage(new File([blob], 'a.png', { type: 'image/png' }), store.pages()[0].id, 200, 50);
    const { bytes, checks } = await engine.export(store.pages(), store.pages()[0].src);
    expect(checks[0].ok).toBeTrue();
    expect(engine.info(engine.open(bytes).pages[0]).images.length).toBe(1);
  });
});
