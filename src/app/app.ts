import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { UpdateService } from './core/update.service';
import { Messages } from './shared/messages';

@Component({ selector: 'app-root', imports: [RouterOutlet, Messages], template: '<router-outlet /><app-messages />' })
export class App {
  constructor() {
    inject(UpdateService).start();
  }
}
