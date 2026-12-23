import { TestBed } from '@angular/core/testing';
import { PRODUCT } from '../../core/product';
import { DocumentStore } from '../../core/document.store';
import { Landing } from './landing';

describe('Landing', () => {
  it('names the product and credits its creator at the end', async () => {
    const f = TestBed.createComponent(Landing);
    await f.whenStable();
    const page = (f.nativeElement as HTMLElement).textContent;
    expect(page).toContain(PRODUCT.name);
    expect(page).toContain(PRODUCT.creator.name);
  });
  it('explains when a dropped file is not a PDF', async () => {
    const f = TestBed.createComponent(Landing);
    (f.componentInstance as unknown as { dropped(d: object): void }).dropped({ files: [new File([''], 'a.txt')] });
    expect(TestBed.inject(DocumentStore).notice()?.text).toContain('a.txt');
  });
});
