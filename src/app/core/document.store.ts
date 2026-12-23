import { Injectable, computed, inject, signal } from '@angular/core';
import type { PdfEngine } from './engine/engine';
import { PasswordNeeded, inv, mul, placeImage, uid, type ImageItem, type LineEdit, type PageState, type TextItem } from './engine/model';
import { download, readBytes, readImage, toJpeg } from './files';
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
  insertAt: number | null;
}

/** The open document: its pages, what is selected, and every action the screens can take. */
@Injectable({ providedIn: 'root' })
export class DocumentStore {
  private readonly pdf = inject(PdfService);
  private readonly printer = inject(PrintService);
  private readonly history = new History<PageState[]>([]);
  private mainSrc = '';
  private saved: PageState[] | null = null;

  readonly engine = signal<PdfEngine | null>(null);
  readonly pages = this.history.value;
  readonly canUndo = this.history.canUndo;
  readonly canRedo = this.history.canRedo;
  readonly fileName = signal('');
  readonly busy = signal('');
  readonly notice = signal<Notice | null>(null);
  readonly password = signal<PasswordRequest | null>(null);
  readonly selection = signal<Selection | null>(null);
  readonly currentPage = signal('');
  /** Letters the original font does not contain, by page. */
  readonly missing = signal<Record<string, string>>({});
  readonly isOpen = computed(() => this.pages().length > 0);
  readonly selectedPage = computed(() => this.pages().find((p) => p.id === this.selection()?.page) ?? null);

  get hasUnsavedWork() {
    return this.isOpen() && this.canUndo() && this.pages() !== this.saved;
  }

  // ---------- files ----------
  async open(file: File, password = ''): Promise<boolean> {
    return this.load(file, password, null);
  }
  async insertPdf(file: File, at: number, password = ''): Promise<boolean> {
    return this.load(file, password, at);
  }
  private async load(file: File, password: string, insertAt: number | null): Promise<boolean> {
    return this.run(
      'Opening your PDF',
      async () => {
        const engine = await this.ready(),
          bytes = await readBytes(file);
        try {
          // Read the new file before letting go of the current one, so a bad file loses nothing.
          const { src, pages } = engine.open(bytes, password);
          this.password.set(null);
          if (insertAt === null) {
            engine.keepOnly(src);
            this.mainSrc = src;
            this.saved = null;
            this.fileName.set(file.name);
            this.selection.set(null);
            this.history.reset(pages);
            this.currentPage.set(pages[0]?.id ?? '');
            if (engine.isSigned(src)) this.say('This PDF is digitally signed. Saving a changed copy will make that signature invalid.');
          } else {
            this.history.push([...this.pages().slice(0, insertAt), ...pages, ...this.pages().slice(insertAt)]);
          }
          return true;
        } catch (e) {
          if (!(e instanceof PasswordNeeded)) throw e;
          this.password.set({ file, reason: e.reason, retry: password !== '', insertAt });
          return false;
        }
      },
      false,
    );
  }
  async save(): Promise<void> {
    await this.run(
      'Saving and checking every edited page',
      async () => {
        const pages = this.pages(),
          { bytes, checks } = await this.engine()!.export(pages, this.mainSrc);
        download(bytes, this.fileName().replace(/\.pdf$/i, '') + '-edited.pdf');
        this.saved = pages;
        const off = checks.filter((c) => !c.ok).map((c) => c.page + 1);
        if (off.length)
          this.say(
            `Saved, but page ${off.join(', ')} looks slightly different from the preview. Please check it before you send it.`,
            'error',
          );
        else
          this.say(
            checks.length
              ? `Saved. Checked ${checks.length} edited ${checks.length === 1 ? 'page' : 'pages'}: the file matches what you see here.`
              : 'Saved.',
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
