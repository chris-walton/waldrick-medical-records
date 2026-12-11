import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Every app page requires a signed-in user; otherwise go to /login. */
export const authGuard: CanActivateFn = async () => {
  // inject() only works before the first await.
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.identity()) return true;
  return (await auth.load()) ? true : router.parseUrl('/login');
};

/** Admin-only pages; members who type the URL go to the dashboard. */
export const adminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const me = auth.identity() ?? (await auth.load());
  return me?.role === 'admin' ? true : router.parseUrl('/dashboard');
};
