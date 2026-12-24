import { Routes } from '@angular/router';
import { PRODUCT } from './core/product';

export const routes: Routes = [
  {
    path: '',
    title: `${PRODUCT.name}: read, edit and create PDFs in your browser`,
    loadComponent: () => import('./features/landing/landing').then((m) => m.Landing),
  },
  { path: 'edit', title: `Editing | ${PRODUCT.name}`, loadComponent: () => import('./features/editor/editor').then((m) => m.Editor) },
  { path: '**', redirectTo: '' },
];
