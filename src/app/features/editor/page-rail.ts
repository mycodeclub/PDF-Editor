import { Component, inject, output, signal } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import type { PageState } from '../../core/engine/model';
import { Icon } from '../../shared/icon';
import { PdfCanvas } from '../../shared/pdf-canvas';

/** Page thumbnails: go to, reorder, rotate, copy, delete and insert. */
@Component({ selector: 'app-page-rail', imports: [PdfCanvas, Icon], templateUrl: './page-rail.html', styleUrl: './page-rail.css' })
export class PageRail {
  protected readonly store = inject(DocumentStore);
  readonly goTo = output<string>();
  readonly insertPdf = output<number>();
  protected readonly dragging = signal<number | null>(null);
  protected readonly target = signal<number | null>(null);
  protected readonly width = 104;

  protected height(p: PageState) {
    const { w, h } = this.store.engine()!.size(p);
    return (this.width * h) / w;
  }
  protected index() {
    return this.store.pages().findIndex((p) => p.id === this.store.currentPage());
  }

  protected start(e: DragEvent, i: number) {
    this.dragging.set(i);
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', String(i));
  }
  protected over(e: DragEvent, i: number) {
    if (this.dragging() !== null) {
      e.preventDefault();
      this.target.set(i);
    }
  }
  protected drop(e: DragEvent, i: number) {
    const from = this.dragging();
    if (from === null) return;
    e.preventDefault();
    this.store.move(from, i);
    this.end();
  }
  protected end() {
    this.dragging.set(null);
    this.target.set(null);
  }
}
