import { computed, signal } from '@angular/core';

/** Undo and redo over immutable snapshots. Changes with the same key in a row count as one step. */
export class History<T> {
  private readonly past = signal<T[]>([]);
  private readonly future = signal<T[]>([]);
  private readonly present;
  private key: string | null = null;

  readonly value;
  readonly canUndo = computed(() => this.past().length > 0);
  readonly canRedo = computed(() => this.future().length > 0);

  constructor(initial: T) {
    this.present = signal(initial);
    this.value = this.present.asReadonly();
  }

  /** Every snapshot that undo or redo can still reach. */
  all(): T[] {
    return [...this.past(), this.present(), ...this.future()];
  }
  reset(value: T) {
    this.past.set([]);
    this.future.set([]);
    this.present.set(value);
    this.key = null;
  }
  push(value: T, key: string | null = null) {
    if (key === null || key !== this.key) this.past.update((p) => [...p.slice(-199), this.present()]);
    this.key = key;
    this.future.set([]);
    this.present.set(value);
  }
  /** Ends a run of merged changes, so the next one is its own undo step. */
  settle() {
    this.key = null;
  }
  undo() {
    this.step(this.past, this.future);
  }
  redo() {
    this.step(this.future, this.past);
  }

  private step(from: typeof this.past, to: typeof this.past) {
    const stack = from();
    if (!stack.length) return;
    to.update((s) => [...s, this.present()]);
    this.present.set(stack[stack.length - 1]);
    from.set(stack.slice(0, -1));
    this.key = null;
  }
}
