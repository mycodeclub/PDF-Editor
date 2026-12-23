import { TestBed } from '@angular/core/testing';
import { PrintService } from './print.service';

describe('PrintService', () => {
  const sheet = async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 20, height: 30 });
    return { image: await new Promise<Blob>((r) => c.toBlob((b) => r(b!))), w: 200, h: 300 };
  };
  it('lays out one image per page before opening the print dialog', async () => {
    const print = spyOn(window, 'print').and.callFake(() => {
      expect(document.querySelectorAll('.print-sheets img').length).toBe(2);
    });
    await TestBed.inject(PrintService).printSheets([await sheet(), await sheet()]);
    expect(print).toHaveBeenCalledTimes(1);
  });
  it('replaces the previous job instead of adding to it', async () => {
    spyOn(window, 'print');
    const service = TestBed.inject(PrintService);
    await service.printSheets([await sheet()]);
    await service.printSheets([await sheet()]);
    expect(document.querySelectorAll('.print-sheets').length).toBe(1);
  });
  afterEach(() => document.querySelectorAll('.print-sheets').forEach((e) => e.remove()));
});
