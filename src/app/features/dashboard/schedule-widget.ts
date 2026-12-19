import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { forkJoin } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { DashboardWidget, FamilyMember, RecordType, ScheduleItem } from '../../core/models';
import { ScheduleDialog, ScheduleDialogData } from '../schedule/schedule-dialog';
import { WidgetFrame } from './widget-frame';

const SHOWN = 5;

/** Local calendar date as YYYY-MM-DD, to compare with due_date. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
}

function whenText(due: string, now: string): string {
  const n = daysBetween(now, due);
  if (n < -1) return `${-n} days overdue`;
  if (n === -1) return '1 day overdue';
  if (n === 0) return 'Due today';
  if (n === 1) return 'Tomorrow';
  if (n < 14) return `In ${n} days`;
  if (n < 60) return `In ${Math.round(n / 7)} weeks`;
  return `In ${Math.round(n / 30)} months`;
}

/** A dashboard card for one family member's next due shots, appointments and checkups. */
@Component({
  selector: 'app-schedule-widget',
  imports: [DatePipe, MatButtonModule, MatIconModule, WidgetFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-widget-frame
      [widgetId]="widget().id"
      title="Coming up"
      icon="event_upcoming"
      tone="mint"
      [member]="member()"
      addLabel="Schedule something"
      seeAllTab="schedule"
      seeAllLabel="See full schedule"
      [canMoveUp]="canMoveUp()"
      [canMoveDown]="canMoveDown()"
      (add)="schedule()"
      (remove)="remove.emit()"
      (move)="move.emit($event)"
    >
      @if (!loaded()) {
        <div class="skeleton" aria-hidden="true"></div>
      } @else if (failed()) {
        <p class="muted pad">Couldn't load {{ firstName() }}'s schedule.</p>
      } @else if (!due().length) {
        <div class="empty">
          <p>Nothing scheduled for {{ firstName() }}.</p>
          <button mat-stroked-button (click)="schedule()"><mat-icon>add</mat-icon> Schedule something</button>
        </div>
      } @else {
        <ul class="items">
          @for (s of due().slice(0, shown); track s.id) {
            <li [class.overdue]="s.due_date! < now">
              <span class="date" aria-hidden="true">
                <span class="mon">{{ s.due_date | date: 'MMM' }}</span>
                <span class="day">{{ s.due_date | date: 'd' }}</span>
              </span>
              <span class="what">
                <b>{{ s.title }}</b>
                <span class="when">
                  {{ whenText(s.due_date!, now) }}
                  @if (s.record_type_label) { · {{ s.record_type_label }} }
                  <span class="sr-only">({{ s.due_date | date: 'mediumDate' }})</span>
                </span>
              </span>
            </li>
          }
        </ul>
        @if (due().length > shown) {
          <p class="muted more">+{{ due().length - shown }} more on the schedule</p>
        }
      }
    </app-widget-frame>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .muted {
        color: var(--text-secondary);
      }
      .pad {
        padding: 16px 0;
      }
      .skeleton {
        height: 200px;
        margin-top: 12px;
        border-radius: 12px;
        background: var(--bg-mint-tint);
      }
      .items {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
      }
      li {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 0;
        border-bottom: 1px solid var(--border-subtle);
      }
      li:last-child {
        border-bottom: none;
      }
      .date {
        flex: none;
        width: 44px;
        padding: 4px 0;
        border-radius: 10px;
        background: var(--bg-mint-tint);
        color: var(--brand-primary);
        display: flex;
        flex-direction: column;
        align-items: center;
        line-height: 1.1;
      }
      .mon {
        font-size: 0.7rem;
        font-weight: 700;
        text-transform: uppercase;
      }
      .day {
        font-family: var(--font-display);
        font-size: 1.15rem;
        font-weight: 700;
      }
      .overdue .date {
        background: var(--status-alert-bg);
        color: var(--brand-coral);
      }
      .what {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .when {
        font-size: 0.85rem;
        color: var(--text-secondary);
      }
      .overdue .when {
        color: var(--brand-coral);
        font-weight: 600;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
      }
      .empty {
        padding: 20px 0 8px;
        color: var(--text-secondary);
      }
      .empty p {
        margin: 0 0 12px;
      }
      .more {
        margin: 8px 0 0;
        font-size: 0.82rem;
      }
    `,
  ],
})
export class ScheduleWidget {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);

  readonly widget = input.required<DashboardWidget>();
  readonly member = input.required<FamilyMember>();
  /** All family members, for the schedule dialog's person picker. */
  readonly members = input<FamilyMember[]>([]);
  readonly canMoveUp = input(false);
  readonly canMoveDown = input(false);
  readonly remove = output<void>();
  readonly move = output<-1 | 1>();

  protected readonly shown = SHOWN;
  protected readonly whenText = whenText;
  protected readonly now = today();

  private readonly items = signal<ScheduleItem[]>([]);
  private recordTypes: RecordType[] = [];
  protected readonly loaded = signal(false);
  protected readonly failed = signal(false);

  protected readonly firstName = computed(() => this.member().name.split(/\s+/)[0]);
  protected readonly due = computed(() =>
    this.items()
      .filter((s) => s.status === 'pending' && s.due_date)
      .sort((a, b) => a.due_date!.localeCompare(b.due_date!)),
  );

  constructor() {
    effect(() => {
      this.widget();
      this.reload();
    });
  }

  private reload(): void {
    forkJoin({
      items: this.api.listSchedule({ familyMemberId: this.member().id }),
      types: this.api.listRecordTypes(),
    }).subscribe({
      next: ({ items, types }) => {
        this.items.set(items);
        this.recordTypes = types;
        this.failed.set(false);
        this.loaded.set(true);
      },
      error: () => {
        this.failed.set(true);
        this.loaded.set(true);
      },
    });
  }

  protected schedule(): void {
    const data: ScheduleDialogData = {
      familyMemberId: this.member().id,
      members: this.members().length ? this.members() : [this.member()],
      recordTypes: this.recordTypes,
    };
    this.dialog
      .open(ScheduleDialog, { data })
      .afterClosed()
      .subscribe((saved) => saved && this.reload());
  }
}
