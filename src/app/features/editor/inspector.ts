import { Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { DocumentStore } from '../../core/document.store';
import type { Family, LineEdit, RGB, StyleChange } from '../../core/engine/model';
import { Icon, type IconName } from '../../shared/icon';

const hex = (c: readonly number[]) =>
  '#' +
  c
    .slice(0, 3)
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
const rgb = (s: string): RGB => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB;

/** The bar for whatever is selected. Every change shows on the page straight away. */
@Component({ selector: 'app-inspector', imports: [Icon], templateUrl: './inspector.html', styleUrl: './inspector.css' })
export class Inspector {
  protected readonly store = inject(DocumentStore);
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  protected readonly anchors: { id: LineEdit['anchor']; icon: IconName; label: string }[] = [
    { id: 'left', icon: 'left', label: 'Keep the left edge in place' },
    { id: 'center', icon: 'center', label: 'Keep it centred' },
    { id: 'right', icon: 'right', label: 'Keep the right edge in place' },
  ];

  protected readonly line = computed(() => {
    const s = this.store.selection(),
      page = this.store.selectedPage();
    if (s?.kind !== 'line' || !page) return null;
    const original = this.store.engine()!.info(page).lines[s.id],
      edit = page.lines[s.id] as LineEdit | undefined;
    return { original, edit, anchor: edit?.anchor ?? 'left', fit: edit?.fit ?? false };
  });
  protected readonly item = computed(() => {
    const s = this.store.selection();
    return s?.kind === 'text' ? (this.store.selectedPage()?.texts.find((t) => t.id === s.id) ?? null) : null;
  });
  /** One shape for both kinds of text, so the controls are written once. */
  protected readonly look = computed(() => {
    const l = this.line(),
      t = this.item();
    if (l) {
      const o = l.original,
        st = l.edit?.style ?? {};
      return {
        text: l.edit?.text ?? o.text,
        family: st.family ?? '',
        bold: st.bold ?? o.bold,
        italic: st.italic ?? o.italic,
        size: st.size ?? o.size,
        color: hex(st.color ?? o.color),
      };
    }
    return t ? { text: t.text, family: t.family, bold: t.bold, italic: t.italic, size: t.size, color: hex(t.color) } : null;
  });
  protected readonly missing = computed(() => (this.line()?.edit ? this.store.missing()[this.store.selection()!.page] : ''));

  constructor() {
    effect(() => {
      const s = this.store.selection();
      if (s && (s.kind === 'line' || s.kind === 'text'))
        setTimeout(() => {
          const f = this.field()?.nativeElement;
          f?.focus({ preventScroll: true });
          if (s.kind === 'text') f?.select();
        });
    });
  }

  protected setText(text: string) {
    if (this.line()) this.editLine({ text: text.replace(/\s*\n\s*/g, ' ') });
    else this.style({ text });
  }
  protected setFamily(v: string) {
    if (this.line()) this.style({ family: (v || undefined) as Family | undefined });
    else this.style({ family: v as Family });
  }
  protected setSize(v: string) {
    const size = parseFloat(v);
    if (size >= 2 && size <= 400) this.style({ size });
  }
  protected setColor(v: string) {
    this.style({ color: rgb(v) });
  }

  protected style(change: StyleChange & { text?: string }) {
    const s = this.store.selection()!;
    if (s.kind === 'text') {
      this.store.editText(s.page, s.id as string, change as object);
      return;
    }
    const style: StyleChange = { ...this.line()!.edit?.style, ...change };
    for (const k of Object.keys(style) as (keyof StyleChange)[]) if (style[k] === undefined) delete style[k];
    this.editLine({ style });
  }
  protected editLine(change: Partial<LineEdit>) {
    const s = this.store.selection()!,
      l = this.line()!;
    const next: LineEdit = { text: l.original.text, style: {}, anchor: 'left', fit: false, ...l.edit, ...change };
    const unchanged = next.text === l.original.text && !Object.keys(next.style).length && !next.fit && next.anchor === 'left';
    this.store.editLine(s.page, s.id as number, unchanged ? null : next);
  }
  protected restore() {
    const s = this.store.selection()!;
    this.store.editLine(s.page, s.id as number, null);
  }
  protected keys(e: KeyboardEvent) {
    e.stopPropagation(); // the page-level shortcuts must not fire while typing
    if (e.key === 'Escape' || (e.key === 'Enter' && this.line())) {
      e.preventDefault();
      this.store.select(null);
    }
  }
}
