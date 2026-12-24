import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { InstallService } from '../../core/install.service';
import { DraftService } from '../../core/drafts/draft.service';
import { DocumentStore, type OpenInto } from '../../core/document.store';
import { isPdf } from '../../core/files';
import { PRODUCT } from '../../core/product';
import { fetchAsset } from '../../core/pdf.service';
import { DropFiles, type Dropped } from '../../shared/drop-files';
import { Icon } from '../../shared/icon';
import { LiveDemo } from './live-demo/live-demo';
import { FEATURES, INK, QUESTIONS, STEPS, TEST_EDITS } from './landing.content';

@Component({
  selector: 'app-landing',
  imports: [DatePipe, DropFiles, Icon, LiveDemo],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class Landing {
  protected readonly store = inject(DocumentStore);
  protected readonly drafts = inject(DraftService);
  protected readonly install = inject(InstallService);
  protected readonly product = PRODUCT;
  protected readonly features = FEATURES;
  protected readonly questions = QUESTIONS;
  protected readonly steps = STEPS;
  protected readonly ink = INK;
  protected readonly total = TEST_EDITS;
  protected readonly step = signal(0);
  /** Where the print comparison is divided, from 0 to 100. */
  protected readonly split = signal(50);
  private readonly router = inject(Router);
  private into: OpenInto = 'edit';

  /** Kept documents, except the one that is open right now. */
  protected readonly kept = computed(() => this.drafts.list().filter((d) => d.id !== this.store.state()?.session));

  constructor() {
    void this.drafts.flush().then(() => this.drafts.refresh());
    // Covers every way a file can finish opening, including after the password question.
    const before = this.store.pages();
    effect(() => {
      if (this.store.isOpen() && this.store.pages() !== before) void this.router.navigateByUrl('/edit');
    });
  }

  protected choose(input: HTMLInputElement, into: OpenInto) {
    this.into = into;
    input.click();
  }
  protected async picked(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.open(file, this.into);
  }
  protected async carryOn(id: string) {
    if (!(await this.drafts.resume(id))) {
      this.store.say('That document could not be opened again.', 'error');
      await this.drafts.refresh();
    }
  }
  protected dropped(d: Dropped) {
    void this.open(d.files[0], 'edit');
  }
  protected create() {
    this.store.reference.set(null);
    void this.store.newDocument();
  }
  protected async sample(into: OpenInto) {
    try {
      await this.open(new File([await fetchAsset('notes.pdf')], 'Waves and interference.pdf', { type: 'application/pdf' }), into);
    } catch (e) {
      this.store.say((e as Error).message, 'error');
    }
  }
  protected resume() {
    void this.router.navigateByUrl('/edit');
  }
  private async open(file: File, into: OpenInto) {
    if (!isPdf(file)) {
      this.store.say(`"${file.name}" isn’t a PDF.`, 'error');
      return;
    }
    if (into === 'edit') this.store.reference.set(null);
    await this.store.open(file, into);
  }
}
