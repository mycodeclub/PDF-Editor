import { TestBed } from '@angular/core/testing';
import { DocumentStore } from '../document.store';
import { DraftDb, KEEP, type Draft } from './draft-db';
import { DRAFT_DB, DraftService } from './draft.service';

describe('Autosave', () => {
  let name: string;
  /** A fresh app on the same browser storage, as after closing the tab. */
  const visit = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: DRAFT_DB, useValue: new DraftDb(name) }] });
    return { store: TestBed.inject(DocumentStore), drafts: TestBed.inject(DraftService) };
  };
  const settle = async (drafts: DraftService) => {
    TestBed.tick();
    await drafts.flush();
  };
  const texts = (store: DocumentStore) => store.pages().flatMap((p) => p.texts.map((t) => t.text));

  beforeEach(() => {
    name = `test-${Math.random()}`;
    sessionStorage.clear();
  });
  afterEach(() => {
    indexedDB.deleteDatabase(name);
  });

  it('brings notes, pictures and the book beside them back after a visit ends', async () => {
    const a = visit();
    await a.store.newDocument();
    a.store.startNotes();
    await a.store.addClipText('Remember this');
    const c = Object.assign(document.createElement('canvas'), { width: 30, height: 20 });
    await a.store.addClipImage(await new Promise<Blob>((r) => c.toBlob((b) => r(b!))));
    await settle(a.drafts);
    expect(a.drafts.status()).toBe('kept');

    const b = visit();
    await b.drafts.refresh();
    expect(await b.drafts.resume(b.drafts.list()[0].id)).toBeTrue();
    expect(texts(b.store)).toEqual(['Remember this']);
    expect(b.store.reference()?.pages.length).toBe(1);
    const out = await b.store.engine()!.export(b.store.pages(), b.store.state()!.mainSrc);
    expect(out.checks.every((x) => x.ok)).toBeTrue();
  });
  it('comes back by itself after a refresh', async () => {
    const a = visit();
    await a.store.newDocument();
    await a.store.addClipText('Still here');
    await settle(a.drafts);
    const b = visit();
    expect(await b.drafts.resumeTab()).toBeTrue();
    expect(texts(b.store)).toEqual(['Still here']);
  });
  it('keeps nothing when a PDF was only looked at', async () => {
    const a = visit();
    await a.store.newDocument();
    await settle(a.drafts);
    await a.drafts.refresh();
    expect(a.drafts.list()).toEqual([]);
  });
  it('deletes a document and its files when asked', async () => {
    const a = visit();
    await a.store.newDocument();
    await a.store.addClipText('Secret');
    await settle(a.drafts);
    const id = a.store.state()!.session;
    await a.drafts.remove(id);
    expect(await new DraftDb(name).load(id)).toBeNull();
  });
  it('keeps the last change even if another document is opened straight away', async () => {
    const a = visit();
    await a.store.newDocument();
    await a.store.addClipText('Typed just before');
    TestBed.tick();
    await a.store.newDocument();
    await settle(a.drafts);
    await a.drafts.refresh();
    expect(a.drafts.list()[0].pages[0].texts[0].text).toBe('Typed just before');
  });
  it('says so when the browser refuses to store anything', async () => {
    const a = visit();
    spyOn(TestBed.inject(DRAFT_DB), 'save').and.rejectWith(new Error('full'));
    await a.store.newDocument();
    await a.store.addClipText('x');
    await settle(a.drafts);
    expect(a.drafts.status()).toBe('failed');
  });
});

describe('DraftDb', () => {
  it('keeps the newest drafts and only the files they use', async () => {
    const name = `test-${Math.random()}`,
      db = new DraftDb(name);
    const draft = (i: number): Draft => ({
      id: `d${i}`,
      name: '',
      created: true,
      mainSrc: '',
      pages: [],
      reference: null,
      updated: i,
      files: [`f${i}`, 'shared'],
    });
    for (let i = 0; i <= KEEP; i++) await db.save(draft(i), () => new Uint8Array([i]));
    expect((await db.list()).map((d) => d.id)).toEqual(['d5', 'd4', 'd3', 'd2', 'd1']);
    expect(await db.load('d0')).toBeNull();
    expect((await db.load('d1'))!.files.size).toBe(2);
    indexedDB.deleteDatabase(name);
  });
});
