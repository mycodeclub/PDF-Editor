import { Component, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { DocumentStore, type OpenInto } from '../../core/document.store';
import { isPdf } from '../../core/files';
import { PRODUCT } from '../../core/product';
import { fetchAsset } from '../../core/pdf.service';
import { DropFiles, type Dropped } from '../../shared/drop-files';
import { Icon } from '../../shared/icon';
import { LiveDemo } from './live-demo/live-demo';
import { FEATURES, INK, QUESTIONS, STEPS, TEST_EDITS } from './landing.content';

@Component({ selector: 'app-landing', imports: [DropFiles, Icon, LiveDemo], templateUrl: './landing.html', styleUrl: './landing.css' })
export class Landing {
  protected readonly store = inject(DocumentStore);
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

  constructor() {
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
