import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ApiService } from '../../core/api.service';
import { AiScopeMap, AiSettings, AiToken } from '../../core/models';
import { ScopeEditor } from './scope-editor';
import { ConnectGuide } from './connect-guide';
import { SharingPanel } from './sharing-panel';
import { TOOL_LABELS } from './ai-buckets';

type View = 'intro' | 'setup' | 'welcome' | 'home' | 'sharing-only';

@Component({
  selector: 'app-ai-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    MatTooltipModule,
    ScopeEditor,
    ConnectGuide,
    SharingPanel,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './ai-page.html',
  styleUrl: './ai-page.scss',
})
export class AiPage {
  private api = inject(ApiService);
  private snackbar = inject(MatSnackBar);

  protected readonly settings = signal<AiSettings | null>(null);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  private readonly override = signal<View | null>(null);
  protected readonly draft = signal<AiScopeMap>({});
  protected readonly confirming = signal<string | null>(null);

  protected readonly view = computed<View>(() => {
    const o = this.override();
    if (o) return o;
    return this.settings()?.setup_at ? 'home' : 'intro';
  });

  protected readonly hasDraft = computed(() => Object.keys(this.draft()).length > 0);
  protected readonly toolLabel = (t: string) => TOOL_LABELS[t] ?? t;

  protected readonly examples = [
    { who: 'you', text: "What's Maddie allergic to?" },
    { who: 'ai', text: 'Peanuts (hives) and penicillin. Her EpiPen is listed under medications.' },
    { who: 'you', text: 'Log my blood pressure, 122 over 79, this morning.' },
    { who: 'ai', text: 'Done. That’s in the normal range, and a little lower than last week.' },
  ];

  constructor() {
    this.load();
  }

  protected load(): void {
    this.api.aiSettings().subscribe({
      next: (s) => {
        this.settings.set(s);
        if (!this.hasDraft() || this.view() === 'home') this.draft.set({ ...s.scopes });
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected go(view: View | null): void {
    this.override.set(view);
    window.scrollTo({ top: 0 });
  }

  protected startSetup(): void {
    const s = this.settings();
    // First-time default: read everything, write nothing.
    this.draft.set(
      s && Object.keys(s.scopes).length
        ? { ...s.scopes }
        : { emergency: 'read', profile: 'read', records: 'read', vitals: 'read', schedule: 'read', documents: 'read' },
    );
    this.go('setup');
  }

  protected saveScopes(next: View | null): void {
    this.saving.set(true);
    this.api.saveAiScopes(this.draft()).subscribe({
      next: () => {
        this.saving.set(false);
        if (next === null) this.snackbar.open('AI access saved. It applies to the next question you ask.', 'OK', { duration: 4000 });
        this.go(next);
        this.load();
      },
      error: () => this.saving.set(false),
    });
  }

  protected tokenCreated(t: AiToken): void {
    this.settings.update((s) => (s ? { ...s, tokens: [{ ...t, token: undefined }, ...s.tokens] } : s));
  }

  protected revokeToken(id: string): void {
    this.confirming.set(null);
    this.api.revokeAiToken(id).subscribe(() => {
      this.settings.update((s) => (s ? { ...s, tokens: s.tokens.filter((t) => t.id !== id) } : s));
      this.snackbar.open('Token revoked. Apps using it are disconnected.', 'OK', { duration: 4000 });
    });
  }

  protected disconnect(id: string, client: string): void {
    this.confirming.set(null);
    this.api.disconnectAiApp(id).subscribe(() => {
      this.settings.update((s) => (s ? { ...s, connections: s.connections.filter((c) => c.id !== id) } : s));
      this.snackbar.open(`${client} is disconnected.`, 'OK', { duration: 4000 });
    });
  }
}
