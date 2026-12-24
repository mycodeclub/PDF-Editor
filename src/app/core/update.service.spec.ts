import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { DocumentStore } from './document.store';
import { UpdateService } from './update.service';

describe('UpdateService', () => {
  let versions: Subject<{ type: string }>;
  const reload = jasmine.createSpy('reload');
  beforeEach(() => {
    versions = new Subject();
    reload.calls.reset();
    TestBed.configureTestingModule({ providers: [{ provide: SwUpdate, useValue: { isEnabled: true, versionUpdates: versions } }] });
    TestBed.inject(UpdateService).start(reload);
  });

  it('moves to a new version when nothing is open', () => {
    versions.next({ type: 'VERSION_READY' });
    expect(reload).toHaveBeenCalled();
  });
  it('leaves an open document alone', async () => {
    await TestBed.inject(DocumentStore).newDocument();
    versions.next({ type: 'VERSION_READY' });
    expect(reload).not.toHaveBeenCalled();
  });
});
