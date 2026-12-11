import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, throwError } from 'rxjs';

/**
 * Surfaces API errors as a snackbar so failures are visible instead of silent.
 * A 401 means the session ended (expired, signed out elsewhere, or access removed),
 * so it goes back to the login page instead.
 */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const snackbar = inject(MatSnackBar);
  const router = inject(Router);

  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      // Sign-in calls and the identity check handle their own errors.
      const quiet = req.url.includes('/api/auth/') || req.url.endsWith('/api/me');

      if (err.status === 401 && !quiet) {
        router.navigateByUrl('/login');
        return throwError(() => err);
      }

      let message = 'Something went wrong.';
      if (err.status === 0) {
        message = 'Cannot reach the server. Is the API running?';
      } else if (typeof err.error?.error === 'string') {
        message = err.error.error;
      } else if (err.message) {
        message = err.message;
      }

      if (!quiet) {
        snackbar.open(message, 'Dismiss', { duration: 6000 });
      }
      return throwError(() => err);
    }),
  );
};
