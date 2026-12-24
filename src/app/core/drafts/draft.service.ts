import { Injectable, InjectionToken, effect, inject, signal, untracked } from '@angular/core';
import { DocumentStore, type DocumentState } from '../document.store';
import { uid } from '../engine/model';
import { DraftDb, type Draft, type StoredFile } from './draft-db';

export const DRAFT_DB = new InjectionToken<DraftDb>('drafts', { providedIn: 'root', factory: () => new DraftDb() });
/** none: nothing changed yet. locked: a password protects the PDF, so no copy is kept. */
export type DraftStatus = 'none' | 'waiting' | 'kept' | 'failed' | 'locked';

const DELAY = 700;
const TAB = 'pdf-editor-draft';

/** Keeps unfinished work in this browser, and brings it back after a refresh, a crash or a closed tab. */
@Injectable({ providedIn: 'root' })
export class DraftService {
  private readonly store = inject(DocumentStore);
  private readonly db = inject(DRAFT_DB);
  readonly status = signal<DraftStatus>('none');
  readonly list = signal<Draft[]>([]);

  private timer = 0;
  private latest: DocumentState | null = null;
  /** The next write, with its files already in hand: the document may be closed before the write starts. */
  private pending: { state: DocumentState; files: Map<string, StoredFile> } | null = null;
  private queue: Promise<void> = Promise.resolve();
  private held: { id: string; free: () => void } | null = null;

  constructor() {
    effect(() => {
      const state = this.store.state(),
        changed = this.store.changed();
      untracked(() => {
        if (this.latest?.session !== state?.session) {
          void this.flush(); // the previous document's last change
          this.latest = null;
          this.status.set('none');
        }
        if (state && changed) this.schedule(state);
      });
    });
    // Phones may close a hidden tab without any further warning.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.flush();
    });
  }

  async refresh() {
    try {
      this.list.set(await this.db.list());
    } catch {
      this.list.set([]);
    } // private windows may refuse storage
  }
  async remove(id: string) {
    await this.db.remove(id).catch(() => this.store.say('That copy could not be deleted. Please try again.', 'error'));
    await this.refresh();
  }

  /** Opens a kept document again. */
  async resume(id: string): Promise<boolean> {
    try {
      const found = await this.db.load(id);
      if (!found) return false;
      // If another tab has it open, carry on as a separate copy so the two do not overwrite each other.
      const session = (await this.hold(id)) ? id : uid();
      return await this.store.restore({ ...found.draft, session }, found.files);
    } catch {
      return false;
    }
  }
  /** After a refresh: whatever this tab was working on. */
  async resumeTab(): Promise<boolean> {
    const id = tab.get();
    return !!id && this.resume(id);
  }

  private schedule(state: DocumentState) {
    this.latest = state;
    if (this.store.isLocked()) {
      this.pending = null;
      this.status.set('locked');
      return;
    }
    this.status.set('waiting');
    this.pending = { state, files: this.store.files(state) };
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), DELAY);
  }
  /** Writes the latest state now, after any write that is still going on. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const job = this.pending;
    this.pending = null;
    if (job) this.queue = this.queue.then(() => this.write(job.state, job.files));
    return this.queue;
  }
  private async write(s: DocumentState, files: Map<string, StoredFile>) {
    try {
      await this.db.save(
        {
          id: s.session,
          name: s.name,
          created: s.created,
          mainSrc: s.mainSrc,
          pages: s.pages,
          reference: s.reference,
          updated: Date.now(),
          files: [...files.keys()],
        },
        (key) => files.get(key)!,
      );
      if (this.latest?.session === s.session) {
        void this.hold(s.session);
        tab.set(s.session);
      }
      if (this.latest === s) this.status.set('kept');
    } catch {
      if (this.latest === s) this.status.set('failed');
    }
  }

  /** Marks a draft as open in this tab until another one is opened. The browser lets go by itself when the tab closes. */
  private async hold(id: string): Promise<boolean> {
    if (this.held?.id === id || !navigator.locks) return true;
    return new Promise<boolean>((done) => {
      void navigator.locks.request(`pdf-editor-${id}`, { ifAvailable: true }, (lock) => {
        done(!!lock);
        if (!lock) return undefined;
        this.held?.free();
        return new Promise<void>((free) => {
          this.held = { id, free };
        });
      });
    });
  }
}

/** Which draft belongs to this tab. Survives a refresh, not a closed tab. */
const tab = {
  get: () => {
    try {
      return sessionStorage.getItem(TAB);
    } catch {
      return null;
    }
  },
  set: (id: string) => {
    try {
      sessionStorage.setItem(TAB, id);
    } catch {
      /* the list on the start page still has it */
    }
  },
};
