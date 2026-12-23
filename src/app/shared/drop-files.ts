import { Directive, output, signal } from '@angular/core';

export interface Dropped {
  files: File[];
  x: number;
  y: number;
  target: Element | null;
}

/** Accepts files dragged in from the desktop. */
@Directive({
  selector: '[appDropFiles]',
  exportAs: 'dropFiles',
  host: { '(dragover)': 'over($event)', '(dragleave)': 'leave($event)', '(drop)': 'drop($event)' },
})
export class DropFiles {
  readonly appDropFiles = output<Dropped>();
  readonly active = signal(false);

  protected over(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    this.active.set(true);
  }
  protected leave(e: DragEvent) {
    if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) this.active.set(false);
  }
  protected drop(e: DragEvent) {
    this.active.set(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    this.appDropFiles.emit({ files, x: e.clientX, y: e.clientY, target: document.elementFromPoint(e.clientX, e.clientY) });
  }
}
