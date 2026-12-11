import { Routes } from '@angular/router';
import { adminGuard, authGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in · CorgiCare',
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    // Supabase sends the browser back here after Google sign-in.
    path: 'auth/callback',
    title: 'Signing in · CorgiCare',
    data: { callback: true },
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/shell').then((m) => m.Shell),
    children: [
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
        path: 'ai',
        title: 'AI · CorgiCare',
        loadComponent: () => import('./features/ai/ai-page').then((m) => m.AiPage),
      },
      {
        path: 'settings',
        title: 'Settings · CorgiCare',
        canActivate: [adminGuard],
        loadComponent: () => import('./features/settings/settings-page').then((m) => m.SettingsPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
