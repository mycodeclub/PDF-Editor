import { Injectable, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { DocumentStore } from './document.store';

/** The offline copy would otherwise show returning visitors the previous version first. */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  private readonly updates = inject(SwUpdate);
  private readonly store = inject(DocumentStore);

  /** Reloads as soon as a new version is ready, but never while a document is open. */
  start(reload = () => location.reload()) {
    if (!this.updates.isEnabled) return;
    this.updates.versionUpdates.subscribe((e) => {
      if (e.type === 'VERSION_READY' && !this.store.isOpen() && !this.store.busy()) reload();
    });
  }
}
