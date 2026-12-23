import { TestBed } from '@angular/core/testing';
import { BRAND } from '../../core/brand';
import { DocumentStore } from '../../core/document.store';
import { Landing } from './landing';

describe('Landing', () => {
  it('names the product and its author', async () => {
    const f = TestBed.createComponent(Landing);
    await f.whenStable();
    const page = (f.nativeElement as HTMLElement).textContent;
    expect(page).toContain(BRAND.product);
    expect(page).toContain(BRAND.author);
  });
  it('explains when a dropped file is not a PDF', async () => {
    const f = TestBed.createComponent(Landing);
    (f.componentInstance as unknown as { dropped(d: object): void }).dropped({ files: [new File([''], 'a.txt')] });
    expect(TestBed.inject(DocumentStore).notice()?.text).toContain('a.txt');
  });
});
