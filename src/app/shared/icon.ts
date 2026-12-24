import { Component, computed, input } from '@angular/core';

const PATHS = {
  undo: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3',
  redo: 'm15 7 5 5-5 5M20 12H9a5 5 0 0 0 0 10h3',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
  save: 'M12 4v11m-5-5 5 5 5-5M5 20h14',
  beside: 'M3 5h18v14H3zM12 5v14M6 9h3M6 12h3',
  contrast: 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 1 1 0 16',
  crop: 'M7 3v14h14M3 7h14v14',
  open: 'M3 19V6h6l2 2h8v3M3 19l3-8h16l-3 8z',
  install: 'M12 3v11m-4-4 4 4 4-4M5 13v7h14v-7',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  rotate: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  pages: 'M6 3h9l4 4v14H6zM15 3v4h4',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  check: 'm5 13 4 4L19 7',
  close: 'M6 6l12 12M18 6 6 18',
  reset: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5',
  left: 'M4 5v14M8 9h12M8 15h7',
  center: 'M12 4v3M12 17v3M5 9h14M8 15h8',
  right: 'M20 5v14M4 9h12M9 15h7',
} as const;
export type IconName = keyof typeof PATHS;

@Component({
  selector: 'app-icon',
  template: `<svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path [attr.d]="path()" />
  </svg>`,
  styles: ':host{display:inline-flex}',
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => PATHS[this.name()]);
}
