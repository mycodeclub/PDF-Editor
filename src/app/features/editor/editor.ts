import { Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PRODUCT } from '../../core/product';
import { DraftService } from '../../core/drafts/draft.service';
import { DocumentStore } from '../../core/document.store';
import { isImage, isPdf } from '../../core/files';
import { Reader } from '../reader/reader';
import { ToneDialog } from '../tone/tone-dialog';
import { DropFiles, type Dropped } from '../../shared/drop-files';
import { Icon } from '../../shared/icon';
import { Inspector } from './inspector';
import { PageRail } from './page-rail';
import { PageView } from './page-view';

@Component({
  selector: 'app-editor',
  imports: [RouterLink, PageRail, PageView, Inspector, Reader, ToneDialog, Icon, DropFiles],
  templateUrl: './editor.html',
  styleUrl: './editor.css',
  host: { '(document:keydown)': 'shortcut($event)', '(document:paste)': 'paste($event)', '(window:beforeunload)': 'guard($event)' },
})
export class Editor {
  protected readonly store = inject(DocumentStore);
  protected readonly drafts = inject(DraftService);
  protected readonly product = PRODUCT;
  protected readonly railOpen = signal(false);
  protected readonly toning = signal(false);
  /** On a phone only one side fits, so this says which. */
  protected readonly side = signal<'ref' | 'doc'>('ref');
  /** A new document with nothing in it yet. */
  protected readonly empty = computed(() => {
    const pages = this.store.pages(),
      p = pages[0];
    return (
      pages.length === 1 &&
      !p.texts.length &&
      !p.images.length &&
      !this.store.engine()!.info(p).lines.length &&
      !this.store.engine()!.info(p).images.length
    );
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly insertInput = viewChild.required<ElementRef<HTMLInputElement>>('docs');
  protected readonly zoom = signal(1);
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly room = signal(800);
  private insertAt = 0;

  /** At zoom 1 a page fills the space it has, up to a comfortable reading width. */
  protected readonly unit = computed(() => {
    const engine = this.store.engine(),
      pages = this.store.pages();
    if (!engine || !pages.length) return 1;
    const widest = Math.max(...pages.map((p) => engine.size(p).w));
    return (Math.min(this.room(), 860) / widest) * this.zoom();
  });
  protected readonly widths = computed(() => new Map(this.store.pages().map((p) => [p.id, this.store.engine()!.size(p).w * this.unit()])));

  constructor() {
    const destroy = inject(DestroyRef);
    const router = inject(Router);
    if (!this.store.isOpen())
      void this.drafts.resumeTab().then((back) => {
        if (!back) void router.navigateByUrl('/');
      });
    const watch = new ResizeObserver(([e]) => this.room.set(e.contentRect.width - (e.contentRect.width < 700 ? 0 : 56)));
    // The page area comes and goes with the mode, so watch whichever one is there.
    effect((clean) => {
      const el = this.stage()?.nativeElement;
      if (!el) return;
      watch.observe(el);
      clean(() => watch.unobserve(el));
    });
    destroy.onDestroy(() => watch.disconnect());
  }

  /** Scrolls just enough that the edit bar never covers the thing being edited. */
  private readonly keepVisible = afterRenderEffect(() => {
    const el = this.stage()?.nativeElement;
    if (!el || !this.store.selection()) return;
    const item = el.querySelector('.handle.on')?.getBoundingClientRect();
    const bar = el.parentElement?.querySelector('app-inspector')?.getBoundingClientRect();
    if (item && bar && item.bottom > bar.top - 16)
      el.scrollBy({ top: Math.min(item.bottom - bar.top + 16, item.top - el.getBoundingClientRect().top - 16) });
  });

  protected track() {
    const el = this.stage()!.nativeElement,
      mid = el.getBoundingClientRect().top + el.clientHeight / 3;
    const page = [...el.querySelectorAll<HTMLElement>('app-page-view')].filter((p) => p.getBoundingClientRect().top <= mid).pop();
    if (page) this.store.currentPage.set(page.dataset['id']!);
  }
  protected goTo(id: string) {
    this.railOpen.set(false);
    this.host.querySelector(`.work [data-id="${id}"]`)?.scrollIntoView({ block: 'start' });
    this.store.currentPage.set(id);
  }
  protected zoomBy(k: number) {
    this.zoom.update((z) => Math.min(4, Math.max(0.5, Math.round(z * k * 100) / 100)));
  }

  protected chooseInsert(at: number) {
    this.insertAt = at;
    this.insertInput().nativeElement.click();
  }
  protected setReading(on: boolean) {
    this.store.select(null);
    this.store.reading.set(on);
  }
  protected async readBeside(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!isPdf(file)) this.store.say(`"${file.name}" isn’t a PDF.`, 'error');
    else if (await this.store.open(file, 'reference')) {
      this.store.reading.set(false);
      this.side.set('ref');
    }
  }
  /** Pasted pictures and text go below what is already on the page. */
  protected async paste(e: ClipboardEvent) {
    if (this.store.reading() || isTyping(e.target)) return;
    const image = [...(e.clipboardData?.files ?? [])].find(isImage),
      text = e.clipboardData?.getData('text/plain');
    if (!image && !text) return;
    e.preventDefault();
    if (image) await this.store.addClipImage(image);
    else await this.store.addClipText(text!);
  }
  protected async picked(input: HTMLInputElement) {
    const files = [...(input.files ?? [])];
    input.value = '';
    await this.take(files);
  }
  protected async dropped(d: Dropped) {
    const el = d.target?.closest<HTMLElement>('app-page-view'),
      id = el?.dataset['id'];
    if (el && id) {
      const box = el.getBoundingClientRect(),
        k = this.unit();
      await this.take(d.files, { id, x: (d.x - box.left) / k, y: (d.y - box.top) / k });
    } else {
      this.insertAt = this.store.pages().length;
      await this.take(d.files);
    }
  }
  private async take(files: File[], spot?: { id: string; x: number; y: number }) {
    for (const f of files) {
      if (isPdf(f)) await this.store.open(f, spot ? this.store.pages().findIndex((p) => p.id === spot.id) + 1 : this.insertAt);
      else if (isImage(f)) await this.store.addImage(f, spot?.id ?? this.store.currentPage(), spot?.x, spot?.y);
      else this.store.say(`"${f.name}" isn’t a PDF or an image.`, 'error');
    }
  }
  protected shortcut(e: KeyboardEvent) {
    const typing = isTyping(e.target);
    const mod = e.ctrlKey || e.metaKey,
      key = e.key.toLowerCase();
    if (mod && key === 's') {
      e.preventDefault();
      void this.store.save();
    } else if (mod && key === 'p') {
      e.preventDefault();
      void this.store.print();
    } else if (typing) return;
    else if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.store.redo();
      else this.store.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      this.store.redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.store.selection()) {
      e.preventDefault();
      this.store.removeSelected();
    } else if (e.key === 'Escape') this.store.select(null);
  }
  protected guard(e: BeforeUnloadEvent) {
    if (this.store.hasUnsavedWork && this.drafts.status() !== 'kept') e.preventDefault();
  }
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
