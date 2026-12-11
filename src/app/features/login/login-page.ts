import { Component, ChangeDetectionStrategy, OnInit, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';

const NEXT_KEY = 'cc_next';

/** Only same-site paths, so ?next= can't send people to another site. */
function safeNext(value: string | null): string | null {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : null;
}

type State = 'idle' | 'redirecting' | 'verifying' | 'not_invited' | 'error' | 'unconfigured';

const QUIPS = [
  'Dr. Corgi will see you meow. Wait, wrong animal.',
  'No treats required. Just your Google account.',
  'Short legs, long memory for vaccine dates.',
  'Paws on the button, please.',
  'Certified good boy. Uncertified physician.',
];

/**
 * The only signed-out page. Sends the browser to Supabase's Google sign-in, and on
 * /auth/callback trades the returned access token for a CorgiCare session cookie.
 */
@Component({
  selector: 'app-login-page',
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <main class="login">
      <div class="paws" aria-hidden="true">
        @for (p of paws; track $index) {
          <mat-icon class="paw" [style.left.%]="p.x" [style.top.%]="p.y" [style.rotate.deg]="p.r" [style.animation-delay.s]="p.d">pets</mat-icon>
        }
      </div>

      <section class="card" aria-labelledby="login-title">
        <div class="mascot">
          <div class="bubble" aria-hidden="true">{{ bubble() }}</div>
          <img src="brand/corgicare-badge-lg.webp" alt="CorgiCare corgi doctor waving" width="200" height="200" />
        </div>

        @switch (state()) {
          @case ('not_invited') {
            <h1 id="login-title">Hmm, I don't know that scent</h1>
            <p class="lead">
              <strong>{{ email() }}</strong> isn't on the family list yet. Ask your family admin to
              invite this Gmail address in <em>Settings → Family access</em>, then come back.
            </p>
            <button mat-stroked-button class="secondary" (click)="signIn()">
              <mat-icon>swap_horiz</mat-icon> Try a different Google account
            </button>
          }
          @case ('verifying') {
            <h1 id="login-title">Sniffing your credentials…</h1>
            <div class="working"><mat-spinner diameter="36" /></div>
          }
          @default {
            <h1 id="login-title">Who's a good patient?</h1>
            <p class="lead">
              You are. Sign in to see the family's health records, shots and checkups.
            </p>

            <button
              class="google"
              type="button"
              (click)="signIn()"
              [disabled]="state() === 'redirecting' || state() === 'unconfigured'"
            >
              <svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true">
                <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
                <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
                <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
              </svg>
              {{ state() === 'redirecting' ? 'Fetching Google…' : 'Sign in with Google' }}
            </button>

            @if (state() === 'unconfigured') {
              <p class="note error">Sign-in isn't set up yet: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are missing.</p>
            }
            @if (state() === 'error') {
              <p class="note error" role="alert">{{ message() }}</p>
            }
          }
        }

        <p class="fine-print"><mat-icon aria-hidden="true">lock</mat-icon> Invite only. Family records stay in the family.</p>
        <p class="legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
      </section>
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
        min-height: 100%;
      }
      .login {
        position: relative;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 32px 16px;
        overflow: hidden;
        background:
          radial-gradient(circle at 15% 20%, rgba(238, 155, 72, 0.35), transparent 40%),
          radial-gradient(circle at 85% 85%, rgba(199, 232, 223, 0.95), transparent 45%),
          linear-gradient(160deg, #f8fbfa 0%, #edf6f3 55%, #fef3e6 100%);
      }
      .paws {
        position: absolute;
        inset: 0;
        pointer-events: none;
      }
      .paw {
        position: absolute;
        font-size: 34px;
        width: 34px;
        height: 34px;
        color: var(--brand-primary);
        opacity: 0;
        animation: pawprint 9s ease-in-out infinite;
      }
      @keyframes pawprint {
        0%, 100% { opacity: 0; transform: scale(0.8); }
        15%, 55% { opacity: 0.12; transform: scale(1); }
        70% { opacity: 0; }
      }
      .card {
        position: relative;
        z-index: 1;
        width: min(440px, 100%);
        padding: 28px 32px 22px;
        border-radius: 28px;
        background: var(--bg-surface);
        border: 1px solid var(--border-subtle);
        box-shadow: 0 24px 60px rgba(22, 35, 54, 0.14);
        text-align: center;
      }
      .mascot {
        display: flex;
        flex-direction: column;
        align-items: center;
        margin-top: -4px;
      }
      .mascot img {
        width: 170px;
        height: 170px;
        filter: drop-shadow(0 10px 20px rgba(15, 92, 91, 0.25));
        animation: wag 2.6s ease-in-out infinite;
        transform-origin: 50% 90%;
      }
      @keyframes wag {
        0%, 100% { transform: rotate(-4deg); }
        50% { transform: rotate(4deg) translateY(-4px); }
      }
      .bubble {
        position: relative;
        max-width: 280px;
        margin-bottom: 14px;
        padding: 8px 14px;
        border-radius: 14px;
        background: var(--brand-apricot);
        color: var(--text-primary);
        font-size: 0.85rem;
        font-weight: 600;
        line-height: 1.35;
        box-shadow: 0 6px 14px rgba(154, 86, 18, 0.2);
      }
      .bubble::after {
        content: '';
        position: absolute;
        left: 50%;
        bottom: -8px;
        transform: translateX(-50%);
        border: 8px solid transparent;
        border-bottom: 0;
        border-top-color: var(--brand-apricot);
      }
      h1 {
        margin: 10px 0 6px;
        font-size: 1.9rem;
        line-height: 1.1;
        color: var(--text-primary);
      }
      .lead {
        margin: 0 auto 22px;
        max-width: 340px;
        color: var(--text-secondary);
        line-height: 1.5;
      }
      .google {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        width: 100%;
        height: 52px;
        border-radius: 999px;
        border: 1px solid var(--border-subtle);
        background: var(--bg-dark-ink);
        color: #fff;
        font: 600 1rem var(--font-body);
        cursor: pointer;
        transition: transform 150ms ease, box-shadow 150ms ease, background 150ms ease;
      }
      .google svg {
        background: #fff;
        border-radius: 50%;
        padding: 4px;
        width: 30px;
        height: 30px;
      }
      .google:hover:not(:disabled) {
        transform: translateY(-2px);
        background: var(--brand-primary);
        box-shadow: 0 10px 22px rgba(15, 92, 91, 0.3);
      }
      .google:focus-visible {
        outline: 3px solid var(--brand-apricot);
        outline-offset: 3px;
      }
      .google:disabled {
        opacity: 0.6;
        cursor: progress;
      }
      .secondary {
        width: 100%;
        height: 48px;
        border-radius: 999px;
      }
      .working {
        display: flex;
        justify-content: center;
        padding: 12px 0 18px;
      }
      .note {
        margin: 14px 0 0;
        font-size: 0.9rem;
      }
      .note.error {
        color: var(--status-alert-text);
      }
      .fine-print {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        margin: 20px 0 0;
        font-size: 0.8rem;
        color: var(--text-muted);
      }
      .fine-print mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
      }
      .legal {
        margin: 6px 0 0;
        font-size: 0.8rem;
        color: var(--text-muted);
      }
      .legal a {
        color: var(--text-muted);
      }
      @media (max-width: 600px) {
        .card { padding: 24px 20px 18px; }
        .mascot img { width: 150px; height: 150px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .paw, .mascot img { animation: none; }
        .paw { opacity: 0.1; }
        .google { transition: none; }
      }
    `,
  ],
})
export class LoginPage implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  protected state = signal<State>('idle');
  protected message = signal('');
  protected email = signal('');
  protected bubble = signal(QUIPS[Math.floor(Math.random() * QUIPS.length)]);
  private supabaseUrl = '';

  protected readonly paws = Array.from({ length: 14 }, (_, i) => ({
    x: (i * 37 + 7) % 95,
    y: (i * 53 + 11) % 92,
    r: (i * 47) % 360,
    d: (i * 0.65) % 9,
  }));

  async ngOnInit(): Promise<void> {
    if (this.route.snapshot.data['callback']) {
      await this.finishSignIn();
      return;
    }
    const next = safeNext(this.route.snapshot.queryParamMap.get('next'));
    if (next) sessionStorage.setItem(NEXT_KEY, next);
    // Already signed in? Skip the login page.
    if (this.auth.identity() || (await this.auth.load())) {
      await this.continue();
      return;
    }
    await this.loadConfig();
  }

  private async loadConfig(): Promise<boolean> {
    try {
      const cfg = await firstValueFrom(this.api.authConfig());
      this.supabaseUrl = cfg.supabaseUrl;
      if (!cfg.configured) this.state.set('unconfigured');
      return cfg.configured;
    } catch {
      this.fail("Can't reach CorgiCare right now. Try again in a moment.");
      return false;
    }
  }

  protected async signIn(): Promise<void> {
    if (!this.supabaseUrl && !(await this.loadConfig())) return;
    this.state.set('redirecting');
    this.bubble.set('Woof! Off to Google…');
    const redirectTo = `${location.origin}/auth/callback`;
    const url = new URL(`${this.supabaseUrl}/auth/v1/authorize`);
    url.searchParams.set('provider', 'google');
    url.searchParams.set('redirect_to', redirectTo);
    // Always show Google's account chooser, so a shared device can switch people.
    url.searchParams.set('prompt', 'select_account');
    location.assign(url.toString());
  }

  /** Supabase returns tokens (or an error) in the URL fragment. */
  private async finishSignIn(): Promise<void> {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const query = new URLSearchParams(location.search);
    // Drop the token from the address bar and history right away.
    history.replaceState(null, '', '/auth/callback');

    const accessToken = hash.get('access_token');
    const error = hash.get('error_description') || query.get('error_description');
    if (!accessToken) {
      this.fail(error ? `Google sign-in didn't finish: ${error}` : 'Sign-in was cancelled. Give it another go.');
      await this.loadConfig();
      return;
    }

    this.state.set('verifying');
    this.bubble.set('Sniff sniff…');
    try {
      await firstValueFrom(this.api.createSession(accessToken));
      await this.auth.load();
      await this.continue();
    } catch (e) {
      await this.loadConfig();
      const err = e as HttpErrorResponse;
      if (err.status === 403 && err.error?.error === 'not_invited') {
        this.email.set(err.error.email ?? 'That account');
        this.bubble.set('Ruh-roh.');
        this.state.set('not_invited');
      } else {
        this.fail(typeof err.error?.error === 'string' ? err.error.error : 'Sign-in failed. Try again.');
      }
    }
  }

  /** Go where sign-in was started from (e.g. an AI app's consent page), else the dashboard. */
  private async continue(): Promise<void> {
    const next = safeNext(sessionStorage.getItem(NEXT_KEY));
    sessionStorage.removeItem(NEXT_KEY);
    // /oauth/* is served by the Worker, not the Angular router.
    if (next?.startsWith('/oauth/')) {
      location.assign(next);
      return;
    }
    await this.router.navigateByUrl(next ?? '/dashboard');
  }

  private fail(msg: string): void {
    this.message.set(msg);
    this.bubble.set('Ruh-roh.');
    this.state.set('error');
  }
}
