import { Routes } from '@angular/router';
import { BRAND } from './core/brand';

export const routes: Routes = [
  {
    path: '',
    title: `${BRAND.product}: free PDF editor by ${BRAND.author}`,
    loadComponent: () => import('./features/landing/landing').then((m) => m.Landing),
  },
  { path: 'edit', title: `${BRAND.product} editor`, loadComponent: () => import('./features/editor/editor').then((m) => m.Editor) },
  { path: '**', redirectTo: '' },
];
