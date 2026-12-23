import { Component, DestroyRef, ElementRef, afterNextRender, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PRODUCT } from '../../core/product';
import { DocumentStore } from '../../core/document.store';
import { isImage, isPdf } from '../../core/files';
import { DropFiles, type Dropped } from '../../shared/drop-files';
import { Icon } from '../../shared/icon';
import { Inspector } from './inspector';
import { PageRail } from './page-rail';
import { PageView } from './page-view';

@Component({
  selector: 'app-editor',
  imports: [RouterLink, PageRail, PageView, Inspector, Icon, DropFiles],
  templateUrl: './editor.html',
  styleUrl: './editor.css',
  host: { '(document:keydown)': 'shortcut($event)', '(window:beforeunload)': 'guard($event)' },
})
export class Editor {
  protected readonly store = inject(DocumentStore);
  protected readonly product = PRODUCT;
  protected readonly railOpen = signal(false);
  protected readonly zoom = signal(1);
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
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
    if (!this.store.isOpen()) void inject(Router).navigateByUrl('/');
    afterNextRender(() => {
      const el = this.stage().nativeElement;
      const watch = new ResizeObserver(() => this.room.set(el.clientWidth - (el.clientWidth < 700 ? 24 : 80)));
      watch.observe(el);
      destroy.onDestroy(() => watch.disconnect());
    });
  }

  /** Scrolls just enough that the edit bar never covers the thing being edited. */
  private readonly keepVisible = afterRenderEffect(() => {
    if (!this.store.selection()) return;
    const el = this.stage().nativeElement,
      item = el.querySelector('.handle.on')?.getBoundingClientRect();
    const bar = el.parentElement?.querySelector('app-inspector')?.getBoundingClientRect();
    if (item && bar && item.bottom > bar.top - 16)
      el.scrollBy({ top: Math.min(item.bottom - bar.top + 16, item.top - el.getBoundingClientRect().top - 16) });
  });

  protected track() {
    const el = this.stage().nativeElement,
      mid = el.getBoundingClientRect().top + el.clientHeight / 3;
    const page = [...el.querySelectorAll<HTMLElement>('app-page-view')].filter((p) => p.getBoundingClientRect().top <= mid).pop();
    if (page) this.store.currentPage.set(page.dataset['id']!);
  }
  protected goTo(id: string) {
    this.railOpen.set(false);
    this.stage().nativeElement.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'start' });
    this.store.currentPage.set(id);
  }
  protected zoomBy(k: number) {
    this.zoom.update((z) => Math.min(4, Math.max(0.5, Math.round(z * k * 100) / 100)));
  }

  protected chooseInsert(at: number, input: HTMLInputElement) {
    this.insertAt = at;
    input.click();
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
      if (isPdf(f)) await this.store.insertPdf(f, spot ? this.store.pages().findIndex((p) => p.id === spot.id) + 1 : this.insertAt);
      else if (isImage(f)) await this.store.addImage(f, spot?.id ?? this.store.currentPage(), spot?.x, spot?.y);
      else this.store.say(`"${f.name}" isn’t a PDF or an image.`, 'error');
    }
  }
  protected shortcut(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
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
    if (this.store.hasUnsavedWork) e.preventDefault();
  }
}
