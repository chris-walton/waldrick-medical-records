import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { BreakpointObserver } from '@angular/cdk/layout';
import { AuthService } from '../core/auth.service';
import { PwaService } from '../core/pwa.service';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  adminOnly?: boolean;
}

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatSidenavModule,
    MatListModule,
    MatIconModule,
    MatButtonModule,
    MatMenuModule,
  ],
  templateUrl: './shell.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly pwa = inject(PwaService);

  private readonly allNav: NavItem[] = [
    { path: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { path: '/family', label: 'Family', icon: 'groups' },
    { path: '/schedule', label: 'Schedule', icon: 'event' },
    { path: '/documents', label: 'Documents', icon: 'folder' },
    { path: '/alerts', label: 'Alerts', icon: 'notifications' },
    { path: '/ai', label: 'AI', icon: 'auto_awesome' },
    { path: '/settings', label: 'Settings', icon: 'settings', adminOnly: true },
  ];

  /** Settings (family access, record types) is for admins only. */
  protected readonly nav = computed(() =>
    this.allNav.filter((item) => !item.adminOnly || this.auth.isAdmin()),
  );

  /** Under 600px the nav overlays the content and starts closed. */
  protected readonly isHandset = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 599px)')
      .pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  protected readonly opened = signal(!window.matchMedia('(max-width: 599px)').matches);

  protected toggle(): void {
    this.opened.update((v) => !v);
  }

  /** Close the overlay nav after picking a page on small screens. */
  protected navigated(): void {
    if (this.isHandset()) this.opened.set(false);
  }
}
