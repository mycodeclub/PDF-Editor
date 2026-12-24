import { Injectable, inject, signal } from '@angular/core';
import { DocumentStore } from './document.store';

/** How this browser installs the app: with our button, by hand, already done, or not known. */
export type InstallWay = 'button' | 'iphone' | 'mac' | 'installed' | 'unknown';

/** Chrome and Edge send this when the app can be installed. It is not in the standard type library. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
interface LaunchWindow extends Window {
  launchQueue?: { setConsumer(take: (p: { files: { getFile(): Promise<File> }[] }) => void): void };
}

export function manualWay(agent: string, touchPoints: number): InstallWay {
  // An iPad says it is a Mac, but a Mac has no touch screen.
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1)) return 'iphone';
  return /Macintosh/.test(agent) && /Version\/[\d.]+ Safari/.test(agent) ? 'mac' : 'unknown';
}

@Injectable({ providedIn: 'root' })
export class InstallService {
  private readonly store = inject(DocumentStore);
  readonly way = signal<InstallWay>(manualWay(navigator.userAgent, navigator.maxTouchPoints));
  private prompt: InstallPrompt | null = null;

  start() {
    if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) this.way.set('installed');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // ask when the visitor presses our button, not on arrival
      this.prompt = e as InstallPrompt;
      this.way.set('button');
    });
    window.addEventListener('appinstalled', () => {
      this.prompt = null;
      this.way.set('installed');
    });
    // The installed app was chosen to open a PDF from the computer's file manager.
    (window as LaunchWindow).launchQueue?.setConsumer((launch) => {
      if (launch.files.length) void launch.files[0].getFile().then((f) => this.store.open(f));
    });
  }

  async ask(): Promise<void> {
    const p = this.prompt;
    if (!p) return;
    this.prompt = null; // a prompt can be shown only once
    await p.prompt();
    if ((await p.userChoice).outcome === 'dismissed') this.way.set('unknown'); // the browser's own menu still works
  }
}
