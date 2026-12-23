import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { DocumentStore } from '../core/document.store';
import { Icon } from './icon';

/** Progress, notices and the password question, shared by every screen. */
@Component({
  selector: 'app-messages',
  imports: [Icon],
  template: ` <div class="stack" role="status" aria-live="polite">
      @if (store.busy()) {
        <p class="toast">{{ store.busy() }}…</p>
      }
      @if (store.notice(); as n) {
        <p class="toast" [class.error]="n.tone === 'error'">
          {{ n.text }} <button type="button" (click)="store.notice.set(null)" aria-label="Dismiss"><app-icon name="close" /></button>
        </p>
      }
    </div>
    <dialog #box (close)="store.password.set(null)">
      <form (submit)="$event.preventDefault(); unlock(pw.value); pw.value = ''">
        <h2>{{ store.password()?.reason === 'owner' ? 'This PDF is locked against changes' : 'This PDF has a password' }}</h2>
        <p>
          {{
            store.password()?.reason === 'owner'
              ? 'Its owner has blocked editing. Enter the owner password to continue.'
              : 'Enter it to open the file. It stays on this device.'
          }}
          The copy you save won’t have a password.
        </p>
        <label for="pw">Password</label>
        <input #pw id="pw" type="password" autocomplete="off" required />
        @if (store.password()?.retry) {
          <p class="wrong">That password didn’t work. Try again.</p>
        }
        <div><button type="button" class="btn" (click)="box.close()">Cancel</button><button class="btn primary">Unlock</button></div>
      </form>
    </dialog>`,
  styles: `
    .stack {
      position: fixed;
      z-index: 10;
      top: 68px;
      left: 50%;
      transform: translateX(-50%);
      display: grid;
      gap: 8px;
      width: max-content;
      max-width: min(560px, calc(100vw - 24px));
    }
    .toast {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 0;
      padding: 11px 16px;
      border-radius: 10px;
      background: var(--ink);
      color: #fff;
      font-size: 15px;
      line-height: 1.4;
      box-shadow: 0 8px 30px #14213d40;
    }
    .toast.error {
      background: #9f2412;
    }
    .toast button {
      display: inline-flex;
      padding: 6px;
      border: 0;
      background: none;
      color: inherit;
      cursor: pointer;
    }
    dialog {
      width: min(420px, calc(100vw - 32px));
      padding: 24px;
      border: 0;
      border-radius: 14px;
      color: var(--ink);
    }
    dialog::backdrop {
      background: #14213d80;
    }
    h2 {
      margin: 0 0 8px;
      font-size: 21px;
    }
    p {
      line-height: 1.5;
    }
    label {
      display: block;
      margin-bottom: 6px;
      font-weight: 600;
    }
    input {
      width: 100%;
      height: 44px;
      padding: 0 12px;
      border: 1px solid var(--line-strong);
      border-radius: 8px;
      font: inherit;
    }
    .wrong {
      color: #9f2412;
    }
    form div {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 20px;
    }
  `,
})
export class Messages {
  protected readonly store = inject(DocumentStore);
  private readonly box = viewChild.required<ElementRef<HTMLDialogElement>>('box');
  constructor() {
    effect(() => {
      const d = this.box().nativeElement;
      if (this.store.password()) {
        if (!d.open) d.showModal();
      } else if (d.open) d.close();
    });
    effect((clean) => {
      const n = this.store.notice();
      if (n?.tone !== 'info') return;
      const t = setTimeout(() => this.store.notice.set(null), 7000);
      clean(() => clearTimeout(t));
    });
  }
  protected async unlock(password: string) {
    const r = this.store.password()!;
    if (r.insertAt === null) await this.store.open(r.file, password);
    else await this.store.insertPdf(r.file, r.insertAt, password);
  }
}
