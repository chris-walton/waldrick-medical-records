import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { DashboardWidget, DashboardWidgetType, FamilyMember } from '../../core/models';
import { WidgetTone } from './widget-frame';

export interface AddWidgetData {
  members: FamilyMember[];
  /** Pre-selected person: the signed-in user's own family member, when linked. */
  defaultMemberId: string | null;
  existing: DashboardWidget[];
}

export interface AddWidgetResult {
  type: DashboardWidgetType;
  member_id: string;
}

const TYPES: { type: DashboardWidgetType; label: string; icon: string; tone: WidgetTone; hint: string }[] = [
  { type: 'bp', label: 'Blood pressure', icon: 'favorite', tone: 'coral', hint: 'Latest reading, its category and pulse, with a trend.' },
  { type: 'weight', label: 'Weight', icon: 'monitor_weight', tone: 'mint', hint: 'Latest weight, BMI and how it has changed.' },
  { type: 'hr', label: 'Heart rate', icon: 'monitor_heart', tone: 'rose', hint: 'Resting pulse, including pulses logged with blood pressure.' },
  { type: 'emergency', label: 'Emergency card', icon: 'emergency', tone: 'coral', hint: 'Blood type, allergies, current medications and conditions.' },
  { type: 'medications', label: 'Medications', icon: 'medication', tone: 'apricot', hint: 'What they take now, with dosage and how often.' },
  { type: 'schedule', label: 'Coming up', icon: 'event_upcoming', tone: 'mint', hint: 'Next shots, appointments and checkups, overdue first.' },
];

/** Pick a widget type and whose data it shows. */
@Component({
  selector: 'app-add-widget-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Add a widget</h2>
    <mat-dialog-content>
      <div class="types" role="radiogroup" aria-label="Widget">
        @for (t of types; track t.type) {
          <button
            type="button"
            class="type"
            role="radio"
            [attr.aria-checked]="type() === t.type"
            [class.on]="type() === t.type"
            (click)="type.set(t.type)"
          >
            <span class="icon tone-{{ t.tone }}" aria-hidden="true"><mat-icon>{{ t.icon }}</mat-icon></span>
            <span class="label">{{ t.label }}</span>
            <span class="hint">{{ t.hint }}</span>
          </button>
        }
      </div>

      <mat-form-field appearance="outline" class="who">
        <mat-label>For</mat-label>
        <mat-select [value]="memberId()" (selectionChange)="memberId.set($event.value)">
          @for (m of data.members; track m.id) {
            <mat-option [value]="m.id">{{ m.name }}{{ m.id === data.defaultMemberId ? ' (you)' : '' }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      @if (duplicate()) {
        <p class="note">That widget is already on your dashboard.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button [disabled]="!memberId() || duplicate()" (click)="add()">Add to dashboard</button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      .types {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
        margin: 4px 0 20px;
      }
      .type {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
        text-align: left;
        padding: 14px;
        border-radius: 16px;
        border: 2px solid var(--border-subtle);
        background: var(--bg-surface);
        cursor: pointer;
        font: inherit;
        color: inherit;
      }
      .type.on {
        border-color: var(--brand-primary);
        background: var(--bg-mint-tint);
      }
      .type:focus-visible {
        outline: 3px solid var(--brand-mint-ring);
        outline-offset: 2px;
      }
      .icon {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-bottom: 4px;
      }
      .tone-mint {
        background: var(--bg-mint-tint);
        color: var(--brand-primary);
      }
      .tone-coral {
        background: var(--status-alert-bg);
        color: var(--brand-coral);
      }
      .tone-apricot {
        background: var(--status-warning-bg);
        color: var(--status-warning-text);
      }
      .tone-rose {
        background: #fdeef4;
        color: #c2417a;
      }
      .label {
        font-weight: 700;
      }
      .hint {
        font-size: 0.82rem;
        color: var(--text-secondary);
        line-height: 1.35;
      }
      .who {
        width: 100%;
      }
      .note {
        margin: 0;
        color: var(--status-warning-text);
        font-size: 0.875rem;
      }
      @media (max-width: 480px) {
        .types {
          grid-template-columns: 1fr;
        }
      }
    `,
  ],
})
export class AddWidgetDialog {
  protected readonly data = inject<AddWidgetData>(MAT_DIALOG_DATA);
  private ref = inject(MatDialogRef<AddWidgetDialog, AddWidgetResult>);

  protected readonly types = TYPES;
  protected readonly type = signal<DashboardWidgetType>(this.firstFreeType());
  protected readonly memberId = signal<string | null>(this.data.defaultMemberId ?? this.data.members[0]?.id ?? null);
  protected readonly duplicate = computed(() =>
    this.data.existing.some((w) => w.type === this.type() && w.member_id === this.memberId()),
  );

  /** Start on a type the user doesn't already have for themselves. */
  private firstFreeType(): DashboardWidgetType {
    const me = this.data.defaultMemberId;
    return TYPES.find((t) => !this.data.existing.some((w) => w.type === t.type && w.member_id === me))?.type ?? 'bp';
  }

  protected add(): void {
    const member_id = this.memberId();
    if (!member_id || this.duplicate()) return;
    this.ref.close({ type: this.type(), member_id });
  }
}
