import { Injectable, computed, inject, signal } from '@angular/core';
import type { StoredFile } from './drafts/draft-db';
import type { Asset, PdfEngine } from './engine/engine';
import { PasswordNeeded, inv, mul, placeImage, uid, type ImageItem, type LineEdit, type PageState, type TextItem } from './engine/model';
import type { Tone } from './engine/tone';
import { download, readBytes, readImage, tidyText, toJpeg } from './files';
import { History } from './history';
import { PdfService } from './pdf.service';
import { PrintService, type PrintSheet } from './print.service';

export type Selection = { kind: 'line' | 'photo'; page: string; id: number } | { kind: 'text' | 'image'; page: string; id: string };
export interface Notice {
  text: string;
  tone: 'info' | 'error';
}
export interface PasswordRequest {
  file: File;
  reason: 'open' | 'owner';
  retry: boolean;
  into: OpenInto;
}
export type OpenInto = 'edit' | 'reference' | 'study' | number;
export interface Reference {
  name: string;
  pages: PageState[];
}
/** Everything needed to bring the open document back later. */
export interface DocumentState {
  session: string;
  name: string;
  created: boolean;
  mainSrc: string;
  pages: PageState[];
  reference: Reference | null;
}
/** Page sizes for new documents, in points. */
export const PAPER = { a4: [595.28, 841.89], a4wide: [841.89, 595.28], letter: [612, 792] } as const;
const MARGIN = 50;

/** The open document: its pages, what is selected, and every action the screens can take. */
@Injectable({ providedIn: 'root' })
export class DocumentStore {
  private readonly pdf = inject(PdfService);
  private readonly printer = inject(PrintService);
  private readonly history = new History<PageState[]>([]);
  private mainSrc = '';
  private saved: PageState[] | null = null;
  private created = false;

  /** Names this piece of work from opening to closing. */
  private readonly session = signal('');
  private readonly restored = signal(false);

  readonly engine = signal<PdfEngine | null>(null);
  readonly pages = this.history.value;
  readonly canUndo = this.history.canUndo;
  readonly canRedo = this.history.canRedo;
  readonly fileName = signal('');
  readonly busy = signal('');
  readonly notice = signal<Notice | null>(null);
  readonly password = signal<PasswordRequest | null>(null);
  /** A second PDF shown next to the open one, to read and take things from. */
  readonly reference = signal<Reference | null>(null);
  /** True while the open document is shown for reading and copying instead of editing. */
  readonly reading = signal(false);
  readonly selection = signal<Selection | null>(null);
  readonly currentPage = signal('');
  /** Letters the original font does not contain, by page. */
  readonly missing = signal<Record<string, string>>({});
  readonly isOpen = computed(() => this.pages().length > 0);
  readonly selectedPage = computed(() => this.pages().find((p) => p.id === this.selection()?.page) ?? null);

  readonly state = computed<DocumentState | null>(() =>
    this.isOpen()
      ? {
          session: this.session(),
          name: this.fileName(),
          created: this.created,
          mainSrc: this.mainSrc,
          pages: this.pages(),
          reference: this.reference(),
        }
      : null,
  );
  /** Whether the user has done anything worth keeping. Only looking at a PDF does not count. */
  readonly changed = computed(() => this.restored() || this.canUndo() || this.canRedo());

  get hasUnsavedWork() {
    return this.isOpen() && this.canUndo() && this.pages() !== this.saved;
  }

  // ---------- files ----------
  /** `into` says where the pages go: a new document, the reading side, both at once for note taking, or a position in this document. */
  async open(file: File, into: OpenInto = 'edit', password = ''): Promise<boolean> {
    return this.run(
      'Opening your PDF',
      async () => {
        const engine = await this.ready(),
          bytes = await readBytes(file);
        try {
          // Read the new file before letting go of the current one, so a bad file loses nothing.
          const { src, pages } = engine.open(bytes, password);
          this.password.set(null);
          if (typeof into === 'number') this.history.push([...this.pages().slice(0, into), ...pages, ...this.pages().slice(into)]);
          else if (into === 'edit') {
            this.start(file.name, src, pages, false);
            if (engine.isSigned(src)) this.say('This PDF is digitally signed. Saving a changed copy will make that signature invalid.');
          } else {
            this.reference.set({ name: file.name, pages });
            if (into === 'study') this.create();
            else this.release();
          }
          return true;
        } catch (e) {
          if (!(e instanceof PasswordNeeded)) throw e;
          this.password.set({ file, reason: e.reason, retry: password !== '', into });
          return false;
        }
      },
      false,
    );
  }
  /** Starts an empty PDF with one page. */
  async newDocument(size: keyof typeof PAPER = 'a4') {
    await this.run(
      'Starting a new PDF',
      async () => {
        await this.ready();
        this.create(size);
      },
      undefined,
    );
  }
  private create(size: keyof typeof PAPER = 'a4') {
    const page = this.engine()!.blank(PAPER[size][0], PAPER[size][1]);
    this.start('My notes.pdf', page.src, [page], true);
  }
  /** Moves the open document to the reading side and starts an empty one next to it. */
  startNotes() {
    this.reference.set({ name: this.fileName(), pages: this.pages() });
    this.create();
  }
  closeReference() {
    this.reference.set(null);
    this.release();
  }
  private start(name: string, src: string, pages: PageState[], created: boolean) {
    this.mainSrc = src;
    this.saved = null;
    this.created = created;
    this.session.set(uid());
    this.restored.set(false);
    this.reading.set(false);
    this.fileName.set(name);
    this.selection.set(null);
    this.history.reset(pages);
    this.currentPage.set(pages[0]?.id ?? '');
    this.release();
  }
  /** The PDFs and pictures a document uses, by the key they are stored under. */
  files(s: DocumentState): Map<string, StoredFile> {
    const engine = this.engine()!,
      pages = [...s.pages, ...(s.reference?.pages ?? [])],
      out = new Map<string, StoredFile>();
    for (const src of [s.mainSrc, ...pages.map((p) => p.src)]) out.set(src, engine.source(src).bytes);
    for (const p of pages) for (const i of p.images) out.set(i.assetId, engine.assets.get(i.assetId)!);
    return out;
  }
  isLocked() {
    const pages = [...this.pages(), ...(this.reference()?.pages ?? [])];
    return [this.mainSrc, ...pages.map((p) => p.src)].some((src) => this.engine()!.source(src).locked);
  }
  async restore(s: DocumentState, files: Map<string, StoredFile>): Promise<boolean> {
    return this.run(
      'Bringing back your work',
      async () => {
        const engine = await this.ready();
        for (const [key, file] of files) {
          if (file instanceof Uint8Array) engine.reopen(key, file);
          else engine.assets.set(key, file as Asset);
        }
        this.reference.set(s.reference);
        this.start(s.name, s.mainSrc, s.pages, s.created);
        this.session.set(s.session);
        this.restored.set(true);
        return true;
      },
      false,
    );
  }
  /** Frees files that neither side uses. Undo steps may still need pages of the open document, so those are kept too. */
  private release() {
    const pages = [...this.history.all(), this.reference()?.pages ?? []].flat();
    this.engine()!.keepOnly(
      new Set([this.mainSrc, ...pages.map((p) => p.src)]),
      new Set(pages.flatMap((p) => p.images.map((i) => i.assetId))),
    );
  }
  async save(): Promise<void> {
    await this.run(
      'Preparing your PDF and checking every edited page',
      async () => {
        const pages = this.pages(),
          { bytes, checks } = await this.engine()!.export(pages, this.mainSrc);
        download(bytes, `${this.fileName().replace(/\.pdf$/i, '') || 'document'}${this.created ? '' : '-edited'}.pdf`);
        this.saved = pages;
        const off = checks.filter((c) => !c.ok).map((c) => c.page + 1);
        if (off.length)
          this.say(
            `Downloaded, but page ${off.join(', ')} looks slightly different from the preview. Please check it before you send it.`,
            'error',
          );
        else
          this.say(
            checks.length
              ? `Downloaded. Checked ${checks.length} edited ${checks.length === 1 ? 'page' : 'pages'}: the file matches what you see here.`
              : 'Downloaded.',
          );
      },
      undefined,
    );
  }
  /** Prints the document as it looks now, including changes that have not been saved. */
  async print(): Promise<void> {
    await this.run(
      'Getting your pages ready to print',
      async () => {
        const engine = this.engine()!;
        if (this.printer.canPrintPdf) return this.printer.printPdf((await engine.export(this.pages(), this.mainSrc)).bytes);
        const sheets: PrintSheet[] = [];
        for (const page of this.pages()) sheets.push({ image: await toJpeg(await engine.render(page, 200 / 72)), ...engine.size(page) });
        return this.printer.printSheets(sheets);
      },
      undefined,
    );
  }
  private async ready() {
    const engine = await this.pdf.ready();
    this.engine.set(engine);
    return engine;
  }
  private async run<T>(label: string, work: () => Promise<T>, otherwise: T): Promise<T> {
    this.busy.set(label);
    await new Promise((done) => setTimeout(done, 20)); // let the label paint first
    try {
      return await work();
    } catch (e) {
      this.say(e instanceof Error ? e.message : 'Something went wrong. Your document is unchanged.', 'error');
      return otherwise;
    } finally {
      this.busy.set('');
    }
  }
  noteMissing(page: string, letters: string) {
    if ((this.missing()[page] ?? '') !== letters) this.missing.update((m) => ({ ...m, [page]: letters }));
  }
  say(text: string, tone: Notice['tone'] = 'info') {
    this.notice.set({ text, tone });
  }

  // ---------- history ----------
  undo() {
    this.selection.set(null);
    this.history.undo();
  }
  redo() {
    this.selection.set(null);
    this.history.redo();
  }
  select(s: Selection | null) {
    this.history.settle();
    this.selection.set(s);
  }

  private patch(id: string, change: (p: PageState) => Partial<PageState>, key: string | null = null) {
    this.history.push(
      this.pages().map((p) => (p.id === id ? { ...p, ...change(p) } : p)),
      key,
    );
  }

  // ---------- content ----------
  editLine(page: string, id: number, edit: LineEdit | null) {
    this.patch(
      page,
      (p) => {
        const lines = { ...p.lines };
        if (edit) lines[id] = edit;
        else delete lines[id];
        return { lines };
      },
      `line/${page}/${id}`,
    );
  }
  addText(page: string, x?: number, y?: number) {
    const p = this.pages().find((q) => q.id === page),
      engine = this.engine();
    if (!p || !engine) return;
    const { w, h, toView } = engine.info(p);
    const item: TextItem = {
      id: uid(),
      m: mul([1, 0, 0, -1, x ?? w * 0.3, y ?? h * 0.4], inv(toView)),
      text: 'New text',
      wrap: Math.max(120, w - (x ?? w * 0.3) - MARGIN),
      family: 'sans',
      bold: false,
      italic: false,
      size: 14,
      color: [20, 20, 20],
    };
    this.patch(page, (q) => ({ texts: [...q.texts, item] }));
    this.select({ kind: 'text', page, id: item.id });
  }
  editText(page: string, id: string, change: Partial<TextItem>) {
    this.patch(page, (p) => ({ texts: p.texts.map((t) => (t.id === id ? { ...t, ...change } : t)) }), `text/${id}`);
  }
  async addImage(file: File, page: string, x?: number, y?: number) {
    await this.run(
      'Adding your image',
      async () => {
        const asset = await readImage(file),
          engine = this.engine()!,
          p = this.pages().find((q) => q.id === page);
        if (!p) return;
        engine.assets.set(asset.id, asset);
        const { w, h, toView } = engine.info(p);
        const k = Math.min((w * 0.45) / asset.w, (h * 0.45) / asset.h, 0.75),
          iw = asset.w * k,
          ih = asset.h * k;
        const item: ImageItem = {
          id: uid(),
          assetId: asset.id,
          m: placeImage(toView, (x ?? w / 2) - iw / 2, (y ?? h / 2) - ih / 2, iw, ih),
        };
        this.patch(page, (q) => ({ images: [...q.images, item] }));
        this.select({ kind: 'image', page, id: item.id });
      },
      undefined,
    );
  }
  editImage(page: string, id: string, change: Partial<ImageItem>) {
    this.patch(page, (p) => ({ images: p.images.map((i) => (i.id === id ? { ...i, ...change } : i)) }), `image/${id}`);
  }
  removeSelected() {
    const s = this.selection();
    if (!s) return;
    if (s.kind === 'line') this.editLine(s.page, s.id, { text: '', style: {}, anchor: 'left', fit: false });
    else
      this.patch(s.page, (p) =>
        s.kind === 'text'
          ? { texts: p.texts.filter((t) => t.id !== s.id) }
          : s.kind === 'image'
            ? { images: p.images.filter((i) => i.id !== s.id) }
            : { removedImages: [...p.removedImages, s.id as number] },
      );
    this.select(null);
  }

  // ---------- taking things from a PDF ----------
  /** Adds text below whatever is already on the current page, going on to new pages as needed. */
  async addClipText(raw: string) {
    let left = tidyText(raw);
    if (!left) return;
    if (/[\u0590-\u109f\u1780-\u17ff\u3040-\ud7ff]/.test(left)) {
      this.say('Text in this script can’t be added as text yet. Use Capture area to add it as a picture.', 'error');
      return;
    }
    await this.place(async (engine, page, room, top) => {
      const { w, toView } = engine.info(page),
        size = 12,
        step = size * 1.2;
      const item = (t: string): TextItem => ({
        id: uid(),
        m: mul([1, 0, 0, -1, MARGIN, top + size], inv(toView)),
        text: t,
        wrap: w - 2 * MARGIN,
        family: 'sans',
        bold: false,
        italic: false,
        size,
        color: [20, 20, 20],
      });
      const rows = await engine.rowsOf(page, item(left)),
        fits = Math.floor(room / step),
        all = rows.length <= fits;
      if (fits < Math.min(rows.length, 2)) return null;
      const now = item(all ? left : rows.slice(0, fits).join('\n'));
      left = rows.slice(fits).join('\n');
      return { page: { ...page, texts: [...page.texts, now] }, select: { kind: 'text', page: page.id, id: now.id }, more: !all };
    });
  }
  /** Adds a picture below whatever is already on the current page. `w` and `h` are its natural size in points. */
  async addClipImage(image: Blob, w?: number, h?: number) {
    const asset = await readImage(new File([image], 'Picture', { type: image.type }));
    this.engine()!.assets.set(asset.id, asset);
    await this.place(async (engine, page, room, top) => {
      const { w: pw, h: ph, toView } = engine.info(page),
        iw = w ?? asset.w * 0.75,
        ih = h ?? asset.h * 0.75;
      const k = Math.min(1, (pw - 2 * MARGIN) / iw, (ph - 2 * MARGIN) / ih);
      if (ih * k > room) return null;
      const item: ImageItem = { id: uid(), assetId: asset.id, m: placeImage(toView, MARGIN, top, iw * k, ih * k) };
      return { page: { ...page, images: [...page.images, item] }, select: { kind: 'image', page: page.id, id: item.id }, more: false };
    });
  }
  /** Finds free space, starting on the current page. `put` returns null when what it has does not fit. */
  private async place(
    put: (
      e: PdfEngine,
      page: PageState,
      room: number,
      top: number,
    ) => Promise<{ page: PageState; select: Selection; more: boolean } | null>,
  ) {
    await this.run(
      'Adding it to your PDF',
      async () => {
        const engine = this.engine()!,
          pages = [...this.pages()];
        let i = Math.max(
            0,
            pages.findIndex((p) => p.id === this.currentPage()),
          ),
          fresh = false;
        for (;;) {
          const { w, h } = engine.size(pages[i]),
            below = await engine.contentBottom(pages[i]),
            top = Math.max(MARGIN, below + 14);
          const done = await put(engine, pages[i], h - MARGIN - top, top);
          if (done) pages[i] = done.page;
          if (done && !done.more) {
            this.history.push(pages);
            this.currentPage.set(done.page.id);
            this.select(done.select);
            return;
          }
          if (!done && fresh) throw new Error('This doesn’t fit on a page.');
          const next = engine.blank(w, h);
          pages.splice(++i, 0, next);
          fresh = true;
        }
      },
      undefined,
    );
  }

  /** Converts pages to black and white, or back to colour when `tone` is null. */
  setTone(ids: string[], tone: Tone | null) {
    const pick = new Set(ids);
    this.selection.set(null);
    this.history.push(this.pages().map((p) => (pick.has(p.id) ? { ...p, tone: tone ?? undefined } : p)));
  }

  // ---------- pages ----------
  addBlank(at: number) {
    const engine = this.engine()!,
      like = this.pages()[Math.max(0, at - 1)],
      { w, h } = like ? engine.size(like) : { w: 595, h: 842 };
    const page = engine.blank(w, h);
    this.history.push([...this.pages().slice(0, at), page, ...this.pages().slice(at)]);
    this.currentPage.set(page.id);
  }
  duplicate(id: string) {
    const i = this.pages().findIndex((p) => p.id === id),
      copy = { ...this.pages()[i], id: uid() };
    this.history.push([...this.pages().slice(0, i + 1), copy, ...this.pages().slice(i + 1)]);
  }
  removePage(id: string) {
    if (this.pages().length === 1) {
      this.say('A PDF needs at least one page.');
      return;
    }
    const i = this.pages().findIndex((p) => p.id === id);
    this.selection.set(null);
    this.history.push(this.pages().filter((p) => p.id !== id));
    this.currentPage.set(this.pages()[Math.min(i, this.pages().length - 1)].id);
  }
  rotate(id: string) {
    this.patch(id, (p) => ({ rot: ((p.rot + 1) % 4) as PageState['rot'] }));
  }
  move(from: number, to: number) {
    if (from === to || to < 0 || to >= this.pages().length) return;
    const pages = [...this.pages()];
    pages.splice(to, 0, ...pages.splice(from, 1));
    this.history.push(pages);
  }
}
