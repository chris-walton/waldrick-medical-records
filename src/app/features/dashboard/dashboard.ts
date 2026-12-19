import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ApiService } from '../../core/api.service';
import { PrivateBadge } from '../../shared/private';
import { AuthService } from '../../core/auth.service';
import { AlertItem, DashboardWidget, FamilyMember, ScheduleItem } from '../../core/models';
import { VitalWidget } from './vital-widget';
import { RecordsWidget } from './records-widget';
import { ScheduleWidget } from './schedule-widget';
import { AddWidgetDialog, AddWidgetData, AddWidgetResult } from './add-widget-dialog';
import { HttpErrorResponse } from '@angular/common/http';

/** Mirrors MAX_WIDGETS in worker/routes/me.ts. */
const MAX_WIDGETS = 24;

@Component({
  selector: 'app-dashboard',
  imports: [
    PrivateBadge,
    DatePipe,
    RouterLink,
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    MatChipsModule,
    MatProgressBarModule,
    VitalWidget,
    RecordsWidget,
    ScheduleWidget,
  ],
  template: `
    <div class="page">
      <section class="hero" aria-labelledby="welcome-title">
        <div class="hero-copy">
          <p class="hero-eyebrow">{{ greeting }} 👋</p>
          <h1 id="welcome-title">
            Welcome to <span class="hero-brand">CorgiCare</span>@if (viewerName(); as name) {,
              <span class="hero-name">{{ name }}</span>
            }
          </h1>
          @if (!loading()) {
            <p class="hero-status">{{ statusLine() }}</p>
            <div class="hero-stats">
              <a class="stat" routerLink="/family">
                <span class="stat-value">{{ members().length }}</span>
                <span class="stat-label">{{ members().length === 1 ? 'family member' : 'family members' }}</span>
              </a>
              <a class="stat" routerLink="/alerts" [class.stat-attention]="alerts().length > 0">
                <span class="stat-value">{{ alerts().length }}</span>
                <span class="stat-label">{{ alerts().length === 1 ? 'alert' : 'alerts' }}</span>
              </a>
              <a class="stat" routerLink="/schedule" [class.stat-attention]="overdueCount() > 0">
                <span class="stat-value">{{ upcoming().length }}</span>
                <span class="stat-label">coming up</span>
              </a>
            </div>
          }
        </div>
        <img
          class="hero-badge"
          src="brand/corgicare-badge-lg.webp"
          alt="CorgiCare corgi doctor waving hello"
          width="240"
          height="240"
        />
      </section>

      @if (loading()) {
        <mat-progress-bar mode="indeterminate" />
      } @else {
        <aside class="tip" aria-label="Today's wellness tip">
          <span class="tip-icon" aria-hidden="true"><mat-icon>pets</mat-icon></span>
          <div>
            <div class="tip-title">Today's tip from Dr. Corgi</div>
            <p class="tip-text">{{ tip }}</p>
          </div>
        </aside>

        <section class="widgets" aria-labelledby="widgets-title">
          <div class="widgets-head">
            <h2 id="widgets-title">My widgets</h2>
            @if (widgetList().length) {
              <button mat-stroked-button (click)="addWidget()"><mat-icon>add</mat-icon> Add widget</button>
            }
          </div>
          @if (widgetList().length) {
            <div class="widget-grid">
              @for (w of widgetList(); track w.widget.id; let i = $index, last = $last) {
                @switch (w.widget.type) {
                  @case ('emergency') {
                    <app-records-widget [widget]="w.widget" [member]="w.member" [canMoveUp]="i > 0" [canMoveDown]="!last" (remove)="removeWidget(w.widget)" (move)="moveWidget(w.widget.id, $event)" />
                  }
                  @case ('medications') {
                    <app-records-widget [widget]="w.widget" [member]="w.member" [canMoveUp]="i > 0" [canMoveDown]="!last" (remove)="removeWidget(w.widget)" (move)="moveWidget(w.widget.id, $event)" />
                  }
                  @case ('schedule') {
                    <app-schedule-widget [widget]="w.widget" [member]="w.member" [members]="members()" [canMoveUp]="i > 0" [canMoveDown]="!last" (remove)="removeWidget(w.widget)" (move)="moveWidget(w.widget.id, $event)" />
                  }
                  @default {
                    <app-vital-widget [widget]="w.widget" [member]="w.member" [canMoveUp]="i > 0" [canMoveDown]="!last" (remove)="removeWidget(w.widget)" (move)="moveWidget(w.widget.id, $event)" />
                  }
                }
              }
            </div>
          } @else if (members().length === 0) {
            <a class="widget-empty" routerLink="/family">
              <span class="widget-empty-icon" aria-hidden="true"><mat-icon>group_add</mat-icon></span>
              <span>
                <b>Add a family member first</b>
                <span class="muted">Widgets show one person's readings, records or schedule. Add someone on the Family page, then pin widgets here.</span>
              </span>
            </a>
          } @else {
            <button class="widget-empty" (click)="addWidget()">
              <span class="widget-empty-icon" aria-hidden="true"><mat-icon>add</mat-icon></span>
              <span>
                <b>Add a widget</b>
                <span class="muted">Pin blood pressure, weight, heart rate, an emergency card, medications or what's coming up, each with a + to add something new.</span>
              </span>
            </button>
          }
        </section>

        <div class="dash-grid">
          <mat-card class="family-card">
            <mat-card-header>
              <mat-card-title>
                <span class="title-icon" aria-hidden="true"><mat-icon>favorite</mat-icon></span> Your family
              </mat-card-title>
            </mat-card-header>
            <mat-card-content>
              @if (members().length === 0) {
                <p class="muted">Add the first family member and CorgiCare will keep an eye on everyone.</p>
                <a mat-flat-button routerLink="/family">Add family</a>
              } @else {
                <div class="member-chips">
                  @for (m of members(); track m.id) {
                    <a class="member-chip" [routerLink]="['/family', m.id]">
                      <span class="chip-avatar" [style.background]="m.color || '#0f5c5b'">{{ m.name.charAt(0).toUpperCase() }}</span>
                      {{ firstName(m.name) }}
                    </a>
                  }
                </div>
              }
            </mat-card-content>
          </mat-card>

          <mat-card>
            <mat-card-header>
              <mat-card-title>
                <span class="title-icon" aria-hidden="true"><mat-icon>notifications_active</mat-icon></span> Alerts
              </mat-card-title>
            </mat-card-header>
            <mat-card-content>
              @if (alerts().length === 0) {
                <p class="all-clear"><mat-icon>check_circle</mat-icon> All clear. Nothing needs attention.</p>
              } @else {
                @for (a of alerts(); track a.id) {
                  <div class="alert-row">
                    <mat-icon class="severity-{{ a.severity }}">{{ severityIcon(a.severity) }}</mat-icon>
                    <div class="alert-body">
                      <div class="alert-title">{{ a.title }}@if (a.is_private) {<app-private-badge />}</div>
                      <div class="muted alert-meta">
                        @if (a.family_member_name) { {{ a.family_member_name }} · }
                        {{ a.message }}
                      </div>
                    </div>
                  </div>
                }
                <a mat-button routerLink="/alerts" class="see-all">See all alerts</a>
              }
            </mat-card-content>
          </mat-card>

          <mat-card>
            <mat-card-header>
              <mat-card-title>
                <span class="title-icon" aria-hidden="true"><mat-icon>event_upcoming</mat-icon></span> Coming up
              </mat-card-title>
            </mat-card-header>
            <mat-card-content>
              @if (upcoming().length === 0) {
                <p class="muted">Nothing on the calendar. Add shots or appointments from a family member's Schedule tab.</p>
              } @else {
                @for (s of upcoming(); track s.id) {
                  <div class="alert-row">
                    <mat-icon [class.severity-urgent]="isOverdue(s)">event</mat-icon>
                    <div class="alert-body">
                      <div class="alert-title">{{ s.title }}@if (s.is_private) {<app-private-badge />}</div>
                      <div class="muted alert-meta">
                        {{ s.family_member_name }} · due {{ s.due_date ? (s.due_date | date: 'mediumDate') : '—' }}
                        @if (isOverdue(s)) { <span class="severity-urgent">(overdue)</span> }
                      </div>
                    </div>
                  </div>
                }
                <a mat-button routerLink="/schedule" class="see-all">Open schedule</a>
              }
            </mat-card-content>
          </mat-card>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [
    `
      .hero {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 24px;
        padding: 32px 40px;
        margin-bottom: 20px;
        border-radius: 24px;
        overflow: hidden;
        background:
          radial-gradient(circle at 88% 20%, rgba(238, 155, 72, 0.28), transparent 45%),
          radial-gradient(circle at 70% 110%, rgba(199, 232, 223, 0.9), transparent 55%),
          linear-gradient(135deg, var(--bg-mint-tint) 0%, #ffffff 100%);
        border: 1px solid var(--border-subtle);
      }
      .hero-copy {
        position: relative;
        z-index: 1;
        max-width: 560px;
      }
      .hero-eyebrow {
        margin: 0 0 6px;
        font-weight: 600;
        color: var(--status-warning-text);
        font-size: 1rem;
      }
      .hero h1 {
        margin: 0;
        font-size: clamp(2rem, 4vw, 2.9rem);
        line-height: 1.05;
        font-weight: 700;
        color: var(--text-primary);
      }
      .hero-name {
        white-space: nowrap;
      }
      .hero-brand {
        color: var(--brand-primary);
      }
      .hero-status {
        margin: 12px 0 20px;
        font-size: 1.05rem;
        color: var(--text-secondary);
        line-height: 1.5;
      }
      .hero-stats {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .stat {
        display: flex;
        align-items: baseline;
        gap: 6px;
        padding: 10px 16px;
        border-radius: 14px;
        background: var(--bg-surface);
        border: 1px solid var(--border-subtle);
        text-decoration: none;
        color: var(--text-secondary);
        transition: transform 150ms ease, box-shadow 150ms ease;
      }
      .stat:hover {
        transform: translateY(-2px);
        box-shadow: 0 6px 16px rgba(22, 35, 54, 0.08);
      }
      .stat:focus-visible {
        outline: 2px solid var(--brand-primary);
        outline-offset: 2px;
      }
      .stat-value {
        font-family: var(--font-display);
        font-size: 1.5rem;
        font-weight: 700;
        color: var(--brand-primary);
      }
      .stat-attention .stat-value {
        color: var(--status-warning-text);
      }
      .stat-label {
        font-size: 0.9rem;
        font-weight: 500;
      }
      .hero-badge {
        flex: none;
        width: 240px;
        height: 240px;
        filter: drop-shadow(0 12px 24px rgba(15, 92, 91, 0.25));
        animation: bob 4s ease-in-out infinite;
      }
      @keyframes bob {
        0%, 100% { transform: translateY(0) rotate(-2deg); }
        50% { transform: translateY(-8px) rotate(2deg); }
      }
      @media (prefers-reduced-motion: reduce) {
        .hero-badge { animation: none; }
        .stat { transition: none; }
      }
      @media (max-width: 720px) {
        .hero {
          flex-direction: column-reverse;
          text-align: center;
          padding: 24px 20px;
        }
        .hero-badge {
          width: 160px;
          height: 160px;
        }
        .hero-stats {
          justify-content: center;
        }
      }

      .tip {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 14px 18px;
        margin-bottom: 20px;
        border-radius: 16px;
        background: var(--status-warning-bg);
        border: 1px solid #f6d9b8;
      }
      .tip-icon {
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        background: var(--brand-apricot);
        color: var(--text-primary);
      }
      .tip-title {
        font-weight: 700;
        font-size: 0.85rem;
        color: var(--status-warning-text);
      }
      .tip-text {
        margin: 2px 0 0;
        color: var(--text-primary);
      }

      .widgets {
        margin-bottom: 24px;
      }
      .widgets-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 12px;
      }
      .widgets-head h2 {
        margin: 0;
        font-size: 1.15rem;
      }
      .widget-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
        gap: 16px;
        align-items: stretch;
      }
      .widget-empty {
        display: flex;
        align-items: center;
        gap: 14px;
        width: 100%;
        padding: 18px 20px;
        border: 2px dashed var(--border-subtle);
        border-radius: 20px;
        background: transparent;
        text-align: left;
        font: inherit;
        color: var(--text-primary);
        cursor: pointer;
        line-height: 1.45;
      }
      a.widget-empty {
        box-sizing: border-box;
        text-decoration: none;
      }
      .widget-empty:hover {
        border-color: var(--brand-mint-ring);
        background: var(--bg-mint-tint);
      }
      .widget-empty:focus-visible {
        outline: 3px solid var(--brand-mint-ring);
        outline-offset: 2px;
      }
      .widget-empty b {
        display: block;
      }
      .widget-empty-icon {
        flex: none;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--brand-primary);
        color: #fff;
      }
      .dash-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
        gap: 16px;
        align-items: start;
      }
      mat-card {
        border-radius: 20px;
      }
      mat-card-title {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 1.15rem;
      }
      .title-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        background: var(--bg-mint-tint);
        color: var(--brand-primary);
      }
      .title-icon mat-icon {
        font-size: 20px;
        width: 20px;
        height: 20px;
      }
      .family-card .title-icon {
        background: #fde8e3;
        color: var(--brand-coral);
      }
      .all-clear {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--status-success-text);
        font-weight: 500;
      }
      .alert-row {
        display: flex;
        gap: 10px;
        padding: 8px 0;
        border-bottom: 1px solid rgba(22, 35, 54, 0.07);
      }
      .alert-row:last-of-type {
        border-bottom: none;
      }
      .alert-title {
        font-weight: 600;
      }
      .alert-meta {
        font-size: 0.85rem;
      }
      .see-all {
        margin-top: 8px;
      }
      .member-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        padding-top: 4px;
      }
      .member-chip {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 14px 5px 5px;
        background: var(--bg-mint-tint);
        border-radius: 999px;
        text-decoration: none;
        color: var(--text-primary);
        font-weight: 600;
        transition: background 150ms ease;
      }
      .member-chip:hover {
        background: var(--brand-mint-ring);
      }
      .chip-avatar {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        color: #fff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 0.85rem;
        font-weight: 700;
      }
    `,
  ],
})
export class Dashboard {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  /** First name of the linked family member, else the part of the email before @. */
  protected viewerName = computed(() => {
    const me = this.auth.identity();
    if (!me) return '';
    if (me.family_member_name) return this.firstName(me.family_member_name);
    return me.email.split('@')[0];
  });

  protected alerts = signal<AlertItem[]>([]);
  protected members = signal<FamilyMember[]>([]);
  private allSchedule = signal<ScheduleItem[]>([]);
  protected loading = signal(true);

  protected upcoming = computed(() =>
    this.allSchedule()
      .filter((s) => s.status === 'pending' && s.due_date)
      .sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))
      .slice(0, 8),
  );

  protected readonly greeting = greetingFor(new Date());
  protected readonly tip = tipFor(new Date());

  protected overdueCount = computed(() => this.upcoming().filter((s) => this.isOverdue(s)).length);

  protected statusLine = computed(() => {
    const members = this.members().length;
    const alerts = this.alerts().length;
    const overdue = this.overdueCount();
    if (members === 0) return "Let's get started. Add your family and we'll help keep everyone healthy and happy.";
    if (overdue > 0) return `${overdue} ${overdue === 1 ? 'item is' : 'items are'} overdue. A quick check-in keeps everyone wagging.`;
    if (alerts > 0) return `${alerts} ${alerts === 1 ? 'thing needs' : 'things need'} a look, but nothing to worry about. We've got your back.`;
    return "Tails are wagging! Everyone's up to date.";
  });

  private dialog = inject(MatDialog);
  private snackbar = inject(MatSnackBar);
  protected widgets = signal<DashboardWidget[]>([]);
  /** Widgets paired with their family member; widgets for removed members drop out. */
  protected widgetList = computed(() =>
    this.widgets()
      .map((widget) => ({ widget, member: this.members().find((m) => m.id === widget.member_id) }))
      .filter((w): w is { widget: DashboardWidget; member: FamilyMember } => !!w.member),
  );

  constructor() {
    forkJoin({
      alerts: this.api.listAlerts(),
      members: this.api.listFamily(),
      schedule: this.api.listSchedule(),
      // Widgets are optional: a failure here shouldn't blank the dashboard.
      widgets: this.api.dashboardWidgets().pipe(catchError(() => of({ widgets: [] as DashboardWidget[] }))),
    }).subscribe({
      next: (res) => {
        this.alerts.set(res.alerts.slice(0, 8));
        this.members.set(res.members);
        this.allSchedule.set(res.schedule);
        this.widgets.set(res.widgets.widgets);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected addWidget(): void {
    if (!this.members().length) return;
    if (this.widgets().length >= MAX_WIDGETS) {
      this.snackbar.open(`You can have up to ${MAX_WIDGETS} widgets. Remove one to add another.`, 'OK', { duration: 6000 });
      return;
    }
    const data: AddWidgetData = {
      members: this.members(),
      defaultMemberId: this.auth.identity()?.family_member_id ?? null,
      existing: this.widgets(),
    };
    this.dialog
      .open<AddWidgetDialog, AddWidgetData, AddWidgetResult>(AddWidgetDialog, { data, width: '520px' })
      .afterClosed()
      .subscribe((res) => {
        if (!res) return;
        this.saveWidgets([...this.widgets(), { id: crypto.randomUUID(), ...res }]);
      });
  }

  protected removeWidget(w: DashboardWidget): void {
    const index = this.widgets().findIndex((x) => x.id === w.id);
    this.saveWidgets(this.widgets().filter((x) => x.id !== w.id), () => {
      this.snackbar
        .open('Widget removed.', 'Undo', { duration: 5000 })
        .onAction()
        .subscribe(() => {
          // Put it back into the list as it is now, so changes made since aren't lost.
          const now = this.widgets();
          if (now.some((x) => x.id === w.id)) return;
          const next = [...now];
          next.splice(Math.min(Math.max(index, 0), next.length), 0, w);
          this.saveWidgets(next);
        });
    });
  }

  /** Swap with the neighbouring visible widget, by id, so hidden widgets can't skew the index. */
  protected moveWidget(id: string, dir: -1 | 1): void {
    const visible = this.widgetList().map((w) => w.widget.id);
    const from = visible.indexOf(id);
    const otherId = visible[from + dir];
    if (from < 0 || !otherId) return;
    const list = [...this.widgets()];
    const a = list.findIndex((w) => w.id === id);
    const b = list.findIndex((w) => w.id === otherId);
    [list[a], list[b]] = [list[b], list[a]];
    this.saveWidgets(list);
  }

  /**
   * Optimistic: show the change at once, roll back and say so if the save fails. Widgets for
   * family members that no longer exist are dropped first; the server rejects them.
   */
  private saveWidgets(next: DashboardWidget[], done?: () => void): void {
    const known = new Set(this.members().map((m) => m.id));
    const pruned = next.filter((w) => known.has(w.member_id));
    const before = this.widgets();
    this.widgets.set(pruned);
    this.api.saveDashboardWidgets(pruned).subscribe({
      next: (res) => {
        this.widgets.set(this.keepUnchanged(res.widgets));
        done?.();
      },
      error: (err: HttpErrorResponse) => {
        this.widgets.set(before);
        const reason = typeof err.error?.error === 'string' ? err.error.error : 'Please try again.';
        this.snackbar.open(`Couldn't save your widgets. ${reason}`, 'OK', { duration: 6000 });
      },
    });
  }

  /**
   * Reuse the current object for any widget the server returned unchanged, so widget inputs
   * keep their reference and the widgets don't refetch their data after every save.
   */
  private keepUnchanged(saved: DashboardWidget[]): DashboardWidget[] {
    const current = new Map(this.widgets().map((w) => [w.id, w]));
    return saved.map((w) => {
      const old = current.get(w.id);
      return old && old.type === w.type && old.member_id === w.member_id ? old : w;
    });
  }

  protected firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? name;
  }

  protected severityIcon(s: string): string {
    return s === 'urgent' ? 'error' : s === 'warning' ? 'warning' : 'info';
  }

  protected isOverdue(s: ScheduleItem): boolean {
    return !!s.due_date && s.due_date < new Date().toISOString().slice(0, 10);
  }
}

function greetingFor(now: Date): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

const TIPS = [
  'A glass of water before each meal is an easy family habit.',
  'Snap a photo of vaccine cards after every visit, then upload it to Documents.',
  'Ten minutes outside together counts. Even a short walk helps everyone sleep better.',
  'Swap screens for a story at bedtime once this week.',
  'Check the first-aid kit: bandages, thermometer and allergy meds still in date?',
  'Fruit on the counter gets eaten. Fruit in the drawer gets forgotten.',
  'Write down questions before a doctor visit so nothing gets missed.',
  'Brush for two minutes, twice a day. A favorite song is about the right length.',
  'Sunscreen works best 15 minutes before heading out.',
  'A regular bedtime, even on weekends, helps kids (and corgis) feel their best.',
  // For the 9 to 10-year-olds:
  'Kids 9 to 10 need about 9 to 12 hours of sleep. Corgis need about 14, but they cheat with naps.',
  'Wash your hands for 20 seconds. That is "Happy Birthday" sung twice, or one very dramatic howl.',
  'Try to move for an hour every day: biking, tag, dancing in the kitchen. It all counts.',
  'Thirsty? Grab water instead of soda. Your teeth will thank you (and so will the dentist).',
  'Wear a helmet every time you ride your bike or scooter, even for a quick trip.',
  'Screen break! Every 20 minutes, look at something 20 feet away for 20 seconds.',
  'Feeling worried or sad? Telling a grown-up you trust is a brave thing to do.',
  'Eat a rainbow: see how many different colored fruits and veggies you can try this week.',
  'Floss once a day. Brushing misses the spots between your teeth where crumbs hide.',
  'Sneeze or cough into your elbow, not your hands. Corgis approve of this move.',
  'Breakfast is brain fuel. Even a banana and some yogurt helps you focus at school.',
  'Pack your backpack light and wear both straps. Your back is still growing!',
];

function tipFor(now: Date): string {
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  return TIPS[day % TIPS.length];
}
