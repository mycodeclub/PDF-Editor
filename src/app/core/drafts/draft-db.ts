import type { Asset } from '../engine/engine';
import type { PageState } from '../engine/model';

/** An unfinished document as it was last seen. The PDFs and pictures it uses are stored once, next to it. */
export interface Draft {
  id: string;
  name: string;
  created: boolean;
  mainSrc: string;
  pages: PageState[];
  reference: { name: string; pages: PageState[] } | null;
  updated: number;
  /** Keys of everything this draft needs from the file store. */
  files: string[];
}
export type StoredFile = Uint8Array | Asset;

const DRAFTS = 'drafts',
  FILES = 'files';
/** Older drafts make room for newer ones. */
export const KEEP = 5;

/** Keeps drafts in the browser's own database on this device. */
export class DraftDb {
  private db?: Promise<IDBDatabase>;
  constructor(private readonly name = 'pdf-editor') {}

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise<IDBDatabase>((done, fail) => {
      const r = indexedDB.open(this.name, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(DRAFTS, { keyPath: 'id' });
        r.result.createObjectStore(FILES);
      };
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    }).catch((e) => {
      this.db = undefined;
      throw e;
    }));
  }

  /** Newest first. */
  async list(): Promise<Draft[]> {
    const tx = (await this.open()).transaction(DRAFTS);
    return newest(await result<Draft[]>(tx.objectStore(DRAFTS).getAll()));
  }

  async load(id: string): Promise<{ draft: Draft; files: Map<string, StoredFile> } | null> {
    const tx = (await this.open()).transaction([DRAFTS, FILES]);
    const draft = await result<Draft | undefined>(tx.objectStore(DRAFTS).get(id));
    if (!draft) return null;
    const found = await Promise.all(draft.files.map((k) => result<StoredFile | undefined>(tx.objectStore(FILES).get(k))));
    return { draft, files: new Map(draft.files.flatMap((k, i) => (found[i] ? [[k, found[i]!] as const] : []))) };
  }

  /** Writes a draft in one step, so a crash halfway leaves the previous version whole. `file` is asked only for what is not stored yet. */
  async save(draft: Draft, file: (key: string) => StoredFile): Promise<void> {
    const tx = (await this.open()).transaction([DRAFTS, FILES], 'readwrite'),
      end = finished(tx);
    tx.objectStore(DRAFTS).put(draft);
    const stored = new Set(await result(tx.objectStore(FILES).getAllKeys()));
    for (const key of draft.files) if (!stored.has(key)) tx.objectStore(FILES).put(file(key), key);
    await this.tidy(tx);
    await end;
  }

  async remove(id: string): Promise<void> {
    const tx = (await this.open()).transaction([DRAFTS, FILES], 'readwrite'),
      end = finished(tx);
    tx.objectStore(DRAFTS).delete(id);
    await this.tidy(tx);
    await end;
  }

  /** Drops the oldest drafts and every file no draft uses. */
  private async tidy(tx: IDBTransaction) {
    const all = newest(await result<Draft[]>(tx.objectStore(DRAFTS).getAll())),
      used = new Set(all.slice(0, KEEP).flatMap((d) => d.files));
    for (const d of all.slice(KEEP)) tx.objectStore(DRAFTS).delete(d.id);
    for (const key of await result(tx.objectStore(FILES).getAllKeys())) if (!used.has(key as string)) tx.objectStore(FILES).delete(key);
  }
}

const newest = (all: Draft[]) => all.sort((a, b) => b.updated - a.updated);
const result = <T>(r: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
const finished = (tx: IDBTransaction) =>
  new Promise<void>((done, fail) => {
    tx.oncomplete = () => done();
    tx.onabort = tx.onerror = () => fail(tx.error);
  });
