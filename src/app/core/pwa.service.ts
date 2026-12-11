import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { MatDialog } from '@angular/material/dialog';
import { ConfirmData, ConfirmDialog } from '../shared/confirm-dialog';
import { filter } from 'rxjs';

/** Chrome/Edge/Android fire this before showing their own install UI. Not in lib.dom. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Progressive web app glue: offers "Install app" where the browser allows it, and asks to
 * refresh (in a dialog) when a new deploy's service worker is ready. The service worker caches only the
 * app shell (see ngsw-config.json); medical data from /api is never cached.
 */
@Injectable({ providedIn: 'root' })
export class PwaService {
  private readonly updates = inject(SwUpdate);
  private readonly dialog = inject(MatDialog);
  private updatePromptOpen = false;
  private installEvent: BeforeInstallPromptEvent | null = null;

  /** True when the browser has offered installation and the app is not yet installed. */
  readonly canInstall = signal(false);

  /** True when running as an installed app rather than in a browser tab. */
  readonly installed = signal(
    window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );

  constructor() {
    const destroyRef = inject(DestroyRef);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      this.installEvent = e as BeforeInstallPromptEvent;
      this.canInstall.set(true);
    };
    const onInstalled = () => {
      this.installEvent = null;
      this.canInstall.set(false);
      this.installed.set(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    destroyRef.onDestroy(() => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    });

    if (!this.updates.isEnabled) return;

    this.updates.versionUpdates
      .pipe(
        filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY'),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe(() => this.promptForUpdate());

    // The cached app can no longer be served (e.g. its files were evicted); start fresh.
    this.updates.unrecoverable
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => location.reload());

    // Installed apps can stay open for days; look for a new deploy hourly and on refocus.
    const check = () => void this.updates.checkForUpdate().catch(() => undefined);
    // Outside Angular's zone: a pending zone timer keeps the app from ever becoming stable,
    // which would hold service-worker registration ('registerWhenStable') to its 30 s fallback.
    const timer = inject(NgZone).runOutsideAngular(() => setInterval(check, 60 * 60 * 1000));
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  /**
   * Asks to refresh into the new version. "Later" keeps the current page; the next launch
   * opens the new version anyway. One dialog at a time, even if several deploys land.
   */
  private promptForUpdate(): void {
    if (this.updatePromptOpen) return;
    this.updatePromptOpen = true;
    this.dialog
      .open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, {
        data: {
          title: 'New version',
          message: 'A new version of CorgiCare is available. Refresh to start using it.',
          confirmLabel: 'Refresh',
          cancelLabel: 'Later',
        },
        width: '400px',
        autoFocus: 'dialog',
      })
      .afterClosed()
      .subscribe((refresh) => {
        this.updatePromptOpen = false;
        if (refresh) location.reload();
      });
  }

  /** Shows the browser's install dialog. */
  async install(): Promise<void> {
    const e = this.installEvent;
    if (!e) return;
    this.installEvent = null;
    this.canInstall.set(false);
    await e.prompt();
    await e.userChoice;
  }
}
