import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { Identity } from './models';

/** Who is signed in. Backed by the HttpOnly cc_session cookie the Worker issues. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private api = inject(ApiService);
  private router = inject(Router);

  readonly identity = signal<Identity | null>(null);
  readonly isAdmin = computed(() => this.identity()?.role === 'admin');
  private readonly managed = computed(() => new Set(this.identity()?.managed_member_ids ?? []));

  /**
   * True when the signed-in user manages this family member (it's them, or they are a
   * guardian), so they can mark the member's items private.
   */
  manages(memberId: string | null | undefined): boolean {
    return !!memberId && this.managed().has(memberId);
  }

  /** Loads the current user, or null when signed out. */
  async load(): Promise<Identity | null> {
    try {
      const me = await firstValueFrom(this.api.me());
      this.identity.set(me);
      return me;
    } catch {
      this.identity.set(null);
      return null;
    }
  }

  async signOut(): Promise<void> {
    try {
      await firstValueFrom(this.api.logout());
    } finally {
      this.identity.set(null);
      await this.router.navigateByUrl('/login');
    }
  }
}
