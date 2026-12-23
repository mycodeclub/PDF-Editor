import { Component, effect, inject } from '@angular/core';
import { Router } from '@angular/router';
import { DocumentStore } from '../../core/document.store';
import { isPdf } from '../../core/files';
import { PRODUCT } from '../../core/product';
import { fetchAsset } from '../../core/pdf.service';
import { DropFiles, type Dropped } from '../../shared/drop-files';
import { LiveDemo } from './live-demo/live-demo';
import { FEATURES, QUESTIONS, TESTS } from './landing.content';

@Component({ selector: 'app-landing', imports: [DropFiles, LiveDemo], templateUrl: './landing.html', styleUrl: './landing.css' })
export class Landing {
  protected readonly store = inject(DocumentStore);
  protected readonly product = PRODUCT;
  protected readonly features = FEATURES;
  protected readonly questions = QUESTIONS;
  protected readonly tests = TESTS;
  protected readonly total = TESTS.reduce((n, t) => n + t.edits, 0);
  private readonly router = inject(Router);

  constructor() {
    // Covers every way a file can finish opening, including after the password question.
    const before = this.store.pages();
    effect(() => {
      if (this.store.isOpen() && this.store.pages() !== before) void this.router.navigateByUrl('/edit');
    });
  }

  protected async picked(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.open(file);
  }
  protected dropped(d: Dropped) {
    void this.open(d.files[0]);
  }
  protected async sample() {
    try {
      await this.open(new File([await fetchAsset('sample.pdf')], 'sample.pdf', { type: 'application/pdf' }));
    } catch (e) {
      this.store.say((e as Error).message, 'error');
    }
  }
  protected resume() {
    void this.router.navigateByUrl('/edit');
  }
  private async open(file: File) {
    if (isPdf(file)) await this.store.open(file);
    else this.store.say(`"${file.name}" isn’t a PDF.`, 'error');
  }
}
