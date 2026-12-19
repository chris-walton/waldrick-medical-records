import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { forkJoin } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { DashboardWidget, FamilyMember, HealthRecord, RecordType } from '../../core/models';
import { RecordDialog, RecordDialogData } from '../records/record-dialog';
import { WidgetFrame } from './widget-frame';

type Kind = 'allergy' | 'medication' | 'condition';

/**
 * Record statuses that mean a medication, condition or allergy no longer applies.
 * Status is free text; this mirrors PAST_STATUS in worker/ai/mcp.ts.
 */
const PAST_STATUS = /\b(stopp?ed|discontinued|inactive|ended|completed|finished|past|former|resolved|historical|no longer|outgrown|cancel+ed)\b/i;
const isPast = (r: HealthRecord) => !!r.status && PAST_STATUS.test(r.status);

interface Row {
  record: HealthRecord;
  detail: string;
}

function extras(r: HealthRecord): Record<string, string> {
  try {
    const v = r.data_json ? JSON.parse(r.data_json) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function detailFor(kind: Kind, r: HealthRecord): string {
  const x = extras(r);
  const parts =
    kind === 'medication' ? [x['dosage'], x['frequency']] : kind === 'allergy' ? [x['reaction'], x['severity']] : [r.status];
  return parts.filter((p) => typeof p === 'string' && p.trim()).join(' · ');
}

function ageText(dob: string | null): string | null {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const now = new Date();
  let years = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) years--;
  if (years >= 2) return `${years} yrs`;
  const months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) - (now.getDate() < d ? 1 : 0);
  return `${Math.max(0, months)} mo`;
}

/**
 * Dashboard cards built from health records: the emergency card (blood type, allergies,
 * current medications and conditions) and the current medications list.
 */
@Component({
  selector: 'app-records-widget',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatMenuModule, WidgetFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-menu #addMenu="matMenu">
      <button mat-menu-item (click)="addRecord('allergy')"><mat-icon>warning_amber</mat-icon> Add allergy</button>
      <button mat-menu-item (click)="addRecord('medication')"><mat-icon>medication</mat-icon> Add medication</button>
      <button mat-menu-item (click)="addRecord('condition')"><mat-icon>monitor_heart</mat-icon> Add condition</button>
    </mat-menu>

    <app-widget-frame
      [widgetId]="widget().id"
      [title]="isEmergency() ? 'Emergency card' : 'Medications'"
      [icon]="isEmergency() ? 'emergency' : 'medication'"
      [tone]="isEmergency() ? 'coral' : 'apricot'"
      [member]="member()"
      [addLabel]="isEmergency() ? 'Add to emergency card' : 'Add medication'"
      [addMenu]="isEmergency() ? addMenu : null"
      seeAllTab="records"
      seeAllLabel="See all records"
      [canMoveUp]="canMoveUp()"
      [canMoveDown]="canMoveDown()"
      (add)="addRecord('medication')"
      (remove)="remove.emit()"
      (move)="move.emit($event)"
    >
      @if (!loaded()) {
        <div class="skeleton" aria-hidden="true"></div>
      } @else if (failed()) {
        <p class="muted pad">Couldn't load {{ firstName() }}'s records.</p>
      } @else if (isEmergency()) {
        <dl class="facts">
          <div><dt>Age</dt><dd>{{ age() ?? '—' }}</dd></div>
          <div><dt>Born</dt><dd>{{ member().date_of_birth ? (member().date_of_birth | date: 'mediumDate') : '—' }}</dd></div>
          <div class="blood"><dt>Blood type</dt><dd>{{ member().blood_type || '—' }}</dd></div>
        </dl>

        <section class="group" [class.alert]="allergies().length > 0" aria-label="Allergies">
          <h3><mat-icon aria-hidden="true">warning_amber</mat-icon> Allergies</h3>
          @for (r of allergies(); track r.record.id) {
            <div class="row"><b>{{ r.record.title }}</b>@if (r.detail) { <span class="detail">{{ r.detail }}</span> }</div>
          } @empty {
            <p class="none">No known allergies recorded</p>
          }
        </section>
        <section class="group" aria-label="Current medications">
          <h3><mat-icon aria-hidden="true">medication</mat-icon> Medications</h3>
          @for (r of currentMeds(); track r.record.id) {
            <div class="row"><b>{{ r.record.title }}</b>@if (r.detail) { <span class="detail">{{ r.detail }}</span> }</div>
          } @empty {
            <p class="none">None recorded</p>
          }
        </section>
        <section class="group" aria-label="Current conditions">
          <h3><mat-icon aria-hidden="true">monitor_heart</mat-icon> Conditions</h3>
          @for (r of conditions(); track r.record.id) {
            <div class="row"><b>{{ r.record.title }}</b>@if (r.detail) { <span class="detail">{{ r.detail }}</span> }</div>
          } @empty {
            <p class="none">None recorded</p>
          }
        </section>
      } @else {
        @if (currentMeds().length) {
          <ul class="meds">
            @for (r of currentMeds(); track r.record.id) {
              <li>
                <span class="pill" aria-hidden="true"><mat-icon>medication</mat-icon></span>
                <span class="med">
                  <b>{{ r.record.title }}</b>
                  <span class="detail">
                    {{ r.detail }}
                    @if (r.record.event_date) { {{ r.detail ? '·' : '' }} since {{ r.record.event_date | date: 'MMM y' }} }
                  </span>
                </span>
              </li>
            }
          </ul>
        } @else {
          <div class="empty">
            <p>No current medications for {{ firstName() }}.</p>
            <button mat-stroked-button (click)="addRecord('medication')"><mat-icon>add</mat-icon> Add a medication</button>
          </div>
        }
        @if (pastMedCount()) {
          <p class="muted past">{{ pastMedCount() }} past {{ pastMedCount() === 1 ? 'medication' : 'medications' }} not shown</p>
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
      .facts {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
        margin: 14px 0 12px;
      }
      .facts div {
        padding: 8px 10px;
        border-radius: 12px;
        background: var(--bg-mint-tint);
      }
      .facts .blood {
        background: var(--status-alert-bg);
      }
      dt {
        font-size: 0.75rem;
        color: var(--text-secondary);
      }
      dd {
        margin: 2px 0 0;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .blood dd {
        color: var(--brand-coral);
        font-size: 1.1rem;
      }
      .group {
        padding: 8px 0;
        border-top: 1px solid var(--border-subtle);
      }
      h3 {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 0 0 4px;
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--text-secondary);
      }
      h3 mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      .group.alert h3 {
        color: var(--brand-coral);
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 2px 8px;
        padding: 2px 0;
      }
      .detail {
        font-size: 0.85rem;
        color: var(--text-secondary);
      }
      .none {
        margin: 0;
        font-size: 0.9rem;
        color: var(--text-muted);
      }
      .meds {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
      }
      .meds li {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 0;
        border-bottom: 1px solid var(--border-subtle);
      }
      .meds li:last-child {
        border-bottom: none;
      }
      .pill {
        flex: none;
        width: 32px;
        height: 32px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--status-warning-bg);
        color: var(--status-warning-text);
      }
      .pill mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      .med {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .empty {
        padding: 20px 0 8px;
        color: var(--text-secondary);
      }
      .empty p {
        margin: 0 0 12px;
      }
      .past {
        margin: 8px 0 0;
        font-size: 0.82rem;
      }
    `,
  ],
})
export class RecordsWidget {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);

  readonly widget = input.required<DashboardWidget>();
  readonly member = input.required<FamilyMember>();
  readonly canMoveUp = input(false);
  readonly canMoveDown = input(false);
  readonly remove = output<void>();
  readonly move = output<-1 | 1>();

  private readonly records = signal<HealthRecord[]>([]);
  private recordTypes: RecordType[] = [];
  protected readonly loaded = signal(false);
  protected readonly failed = signal(false);

  protected readonly isEmergency = computed(() => this.widget().type === 'emergency');
  protected readonly firstName = computed(() => this.member().name.split(/\s+/)[0]);
  protected readonly age = computed(() => ageText(this.member().date_of_birth));

  private rows(kind: Kind, past: boolean): Row[] {
    return this.records()
      .filter((r) => r.record_type_key === kind && isPast(r) === past)
      .map((record) => ({ record, detail: detailFor(kind, record) }));
  }

  protected readonly allergies = computed(() => this.rows('allergy', false));
  protected readonly currentMeds = computed(() => this.rows('medication', false));
  protected readonly conditions = computed(() => this.rows('condition', false));
  protected readonly pastMedCount = computed(() => this.rows('medication', true).length);

  constructor() {
    effect(() => {
      this.widget();
      this.reload();
    });
  }

  private reload(): void {
    forkJoin({
      records: this.api.listRecords({ familyMemberId: this.member().id }),
      types: this.api.listRecordTypes(),
    }).subscribe({
      next: ({ records, types }) => {
        this.records.set(records);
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

  protected addRecord(kind: Kind): void {
    if (!this.recordTypes.some((t) => t.key === kind)) return;
    const data: RecordDialogData = {
      familyMemberId: this.member().id,
      recordTypes: this.recordTypes,
      lockedTypeKey: kind,
    };
    this.dialog
      .open(RecordDialog, { data })
      .afterClosed()
      .subscribe((saved) => saved && this.reload());
  }
}
