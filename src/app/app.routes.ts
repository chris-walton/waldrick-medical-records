import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'dashboard',
    title: 'Dashboard · CorgiCare',
    loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard),
  },
  {
    path: 'family',
    title: 'Family · CorgiCare',
    loadComponent: () => import('./features/family/family-list').then((m) => m.FamilyList),
  },
  {
    path: 'family/:id',
    title: 'Family member · CorgiCare',
    loadComponent: () => import('./features/family/family-detail').then((m) => m.FamilyDetail),
  },
  {
    path: 'schedule',
    title: 'Schedule · CorgiCare',
    loadComponent: () => import('./features/schedule/schedule-page').then((m) => m.SchedulePage),
  },
  {
    path: 'documents',
    title: 'Documents · CorgiCare',
    loadComponent: () => import('./features/documents/documents-page').then((m) => m.DocumentsPage),
  },
  {
    path: 'alerts',
    title: 'Alerts · CorgiCare',
    loadComponent: () => import('./features/alerts/alerts-page').then((m) => m.AlertsPage),
  },
  {
    path: 'settings',
    title: 'Settings · CorgiCare',
    loadComponent: () => import('./features/settings/settings-page').then((m) => m.SettingsPage),
  },
  { path: '**', redirectTo: 'dashboard' },
];
