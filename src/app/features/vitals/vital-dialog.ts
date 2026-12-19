import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { FamilyMember, Vital, VitalKind } from '../../core/models';
import { PrivateToggle } from '../../shared/private';
import {
  BpStandard,
  TONE_COLOR,
  UnitSystem,
  ageInMonths,
  classifyBp,
  classifyHeartRate,
  formatHeight,
  formatLength,
  isClassified,
  cmToIn,
  inToCm,
  kgToLb,
  lbToKg,
} from '../../core/health-metrics';

export interface VitalDialogData {
  kind: VitalKind;
  member: FamilyMember;
  units: UnitSystem;
  showInsights: boolean;
  bpStandard: BpStandard;
  vital?: Vital;
  /** Starting value of "Keep private" for a new reading (the latest reading's choice). */
  defaultPrivate?: boolean;
}

/** Local wall-clock now as 'YYYY-MM-DDTHH:MM' for datetime-local inputs. */
function localNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

@Component({
  selector: 'app-vital-dialog',
  imports: [FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, PrivateToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      {{ editing ? 'Edit' : 'Add' }} {{ title }}
    </h2>
    <mat-dialog-content>
      <form class="dialog-form" (ngSubmit)="save()">
        @if (data.kind === 'bp') {
          <div class="row3">
            <mat-form-field appearance="outline">
              <mat-label>Systolic</mat-label>
              <input matInput type="number" inputmode="numeric" name="sys" [ngModel]="systolic()" (ngModelChange)="systolic.set($event)" required cdkFocusInitial />
              <span matTextSuffix>mmHg</span>
              <mat-hint>Top number</mat-hint>
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Diastolic</mat-label>
              <input matInput type="number" inputmode="numeric" name="dia" [ngModel]="diastolic()" (ngModelChange)="diastolic.set($event)" required />
              <span matTextSuffix>mmHg</span>
              <mat-hint>Bottom number</mat-hint>
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Pulse</mat-label>
              <input matInput type="number" inputmode="numeric" name="pulse" [ngModel]="pulse()" (ngModelChange)="pulse.set($event)" />
              <span matTextSuffix>bpm</span>
              <mat-hint>Optional</mat-hint>
            </mat-form-field>
          </div>
          @if (data.showInsights && bpPreview(); as c) {
            <div class="preview" role="status">
              <span class="dot" [style.background]="toneColor[c.tone]"></span>
              <div>
                <strong>{{ c.label }}</strong>
                <div class="muted small">{{ c.range }}</div>
              </div>
            </div>
          }
        } @else if (data.kind === 'hr') {
          <mat-form-field appearance="outline">
            <mat-label>Heart rate</mat-label>
            <input matInput type="number" inputmode="numeric" name="hr" [ngModel]="pulse()" (ngModelChange)="pulse.set($event)" required cdkFocusInitial />
            <span matTextSuffix>bpm</span>
            <mat-hint>Resting: sit quietly for 5 minutes first</mat-hint>
          </mat-form-field>
          @if (data.showInsights && hrPreview(); as c) {
            <div class="preview" role="status">
              <span class="dot" [style.background]="toneColor[c.tone]"></span>
              <div>
                <strong>{{ c.label }}</strong>
                <div class="muted small">{{ c.range }}</div>
              </div>
            </div>
          }
        } @else {
          <mat-form-field appearance="outline">
            <mat-label>Weight</mat-label>
            <input matInput type="number" inputmode="decimal" step="0.1" name="weight" [(ngModel)]="weight" required cdkFocusInitial />
            <span matTextSuffix>{{ imperial ? 'lb' : 'kg' }}</span>
          </mat-form-field>
          @if (!customMeasurements()) {
            <p class="muted small hint">
              {{ measurementsNote }}
              <button type="button" class="link-button" (click)="customizeMeasurements()">
                {{ editing ? 'Correct' : 'Different for this reading?' }}
              </button>
            </p>
          } @else {
            <p class="muted small hint">
              Height and waist for this reading only. The profile isn’t changed.
            </p>
            @if (imperial) {
              <div class="row3">
                <mat-form-field appearance="outline">
                  <mat-label>Height (ft)</mat-label>
                  <input matInput type="number" inputmode="numeric" name="hft" [(ngModel)]="heightFt" />
                </mat-form-field>
                <mat-form-field appearance="outline">
                  <mat-label>Height (in)</mat-label>
                  <input matInput type="number" inputmode="decimal" step="0.5" name="hin" [(ngModel)]="heightIn" />
                </mat-form-field>
                <mat-form-field appearance="outline">
                  <mat-label>Waist</mat-label>
                  <input matInput type="number" inputmode="decimal" step="0.1" name="waist" [(ngModel)]="waist" />
                  <span matTextSuffix>in</span>
                </mat-form-field>
              </div>
            } @else {
              <div class="row2">
                <mat-form-field appearance="outline">
                  <mat-label>Height</mat-label>
                  <input matInput type="number" inputmode="decimal" name="hcm" [(ngModel)]="heightCm" />
                  <span matTextSuffix>cm</span>
                </mat-form-field>
                <mat-form-field appearance="outline">
                  <mat-label>Waist</mat-label>
                  <input matInput type="number" inputmode="decimal" step="0.1" name="waist" [(ngModel)]="waist" />
                  <span matTextSuffix>cm</span>
                </mat-form-field>
              </div>
            }
          }
        }

        <mat-form-field appearance="outline">
          <mat-label>Date &amp; time</mat-label>
          <input matInput type="datetime-local" name="at" [(ngModel)]="measuredAt" required />
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>Note</mat-label>
          <input matInput name="notes" [(ngModel)]="notes" [placeholder]="data.kind === 'bp' ? 'e.g. left arm, seated, after coffee' : ''" />
        </mat-form-field>
        <app-private-toggle [memberId]="data.member.id" [checked]="isPrivate()" (checkedChange)="isPrivate.set($event)" />
        @if (error()) {
          <p class="severity-urgent small" role="alert">{{ error() }}</p>
        }
        <button type="submit" hidden></button>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" [disabled]="!valid() || saving()" (click)="save()">
        {{ saving() ? 'Saving…' : 'Save' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      /* Room for the first row's floating labels, which otherwise clip at the top edge. */
      .dialog-form {
        padding-top: 8px;
      }
      .row3 {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
      }
      .preview {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        margin: 8px 0 12px;
        border-radius: 8px;
        background: var(--bg-canvas);
      }
      .dot {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        flex: 0 0 auto;
      }
      .small {
        font-size: 0.8rem;
      }
      .row2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .link-button {
        border: 0;
        padding: 0;
        background: none;
        font: inherit;
        color: var(--brand-primary);
        text-decoration: underline;
        cursor: pointer;
      }
      .hint {
        margin: -12px 0 12px;
      }
    `,
  ],
})
export class VitalDialog {
  protected data = inject<VitalDialogData>(MAT_DIALOG_DATA);
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private ref = inject(MatDialogRef<VitalDialog, Vital>);

  protected readonly editing = !!this.data.vital;
  protected readonly imperial = this.data.units === 'imperial';
  protected readonly toneColor = TONE_COLOR;
  protected saving = signal(false);
  protected error = signal('');

  protected systolic = signal<number | null>(this.data.vital?.systolic ?? null);
  protected diastolic = signal<number | null>(this.data.vital?.diastolic ?? null);
  protected pulse = signal<number | null>(this.data.vital?.pulse ?? null);
  protected weight: number | null = null;
  protected measuredAt = this.data.vital?.measured_at ?? localNow();
  protected notes = this.data.vital?.notes ?? '';

  /** Height and waist come from the profile (new readings) or the reading itself (edits). */
  protected readonly measurementsNote = this.buildMeasurementsNote();

  /** Per-reading height/waist, shown only when the user opts in (backdated or corrected readings). */
  protected customMeasurements = signal(false);
  protected heightFt: number | null = null;
  protected heightIn: number | null = null;
  protected heightCm: number | null = null;
  protected waist: number | null = null;
  protected isPrivate = signal(this.data.vital ? !!this.data.vital.is_private : !!this.data.defaultPrivate);

  constructor() {
    const v = this.data.vital;
    if (v?.weight_kg != null) this.weight = round1(this.imperial ? kgToLb(v.weight_kg) : v.weight_kg);
  }

  /** Opens the per-reading fields, prefilled from the reading (edit) or the profile (new). */
  protected customizeMeasurements(): void {
    const src = this.data.vital ?? this.data.member;
    if (src.height_cm != null) {
      if (this.imperial) {
        // Round first so 71.97 in shows as 6 ft 0 in, not 5 ft 12 in.
        const total = round1(cmToIn(src.height_cm));
        this.heightFt = Math.floor(total / 12);
        this.heightIn = round1(total - this.heightFt * 12);
      } else {
        this.heightCm = round1(src.height_cm);
      }
    }
    if (src.waist_cm != null) this.waist = round1(this.imperial ? cmToIn(src.waist_cm) : src.waist_cm);
    this.customMeasurements.set(true);
  }

  private heightCmValue(): number | null {
    if (this.imperial) {
      if (!this.heightFt && !this.heightIn) return null;
      return round2(inToCm((this.heightFt ?? 0) * 12 + (this.heightIn ?? 0)));
    }
    return this.heightCm ? round2(Number(this.heightCm)) : null;
  }

  private buildMeasurementsNote(): string {
    const src = this.data.vital ?? this.data.member;
    const u = this.data.units;
    const parts = [
      src.height_cm != null ? `height ${formatHeight(src.height_cm, u)}` : null,
      src.waist_cm != null ? `waist ${formatLength(src.waist_cm, u)}` : null,
    ].filter(Boolean);
    if (this.data.vital) {
      return parts.length ? `Recorded with ${parts.join(' and ')}.` : 'No height or waist was recorded with this reading.';
    }
    return parts.length
      ? `Saves with ${this.data.member.name}’s current ${parts.join(' and ')}. Use “Update height & waist” when they change.`
      : 'No height or waist on file. Use “Update height & waist” to add them for BMI and waist insights.';
  }

  protected bpPreview = computed(() => {
    const s = Number(this.systolic());
    const d = Number(this.diastolic());
    if (!s || !d || d >= s) return null;
    const res = classifyBp(
      s,
      d,
      ageInMonths(this.data.member.date_of_birth, this.measuredAt),
      this.data.bpStandard,
    );
    return isClassified(res) ? res : null;
  });

  protected hrPreview = computed(() => {
    const bpm = Number(this.pulse());
    if (!bpm || bpm < 20) return null;
    return classifyHeartRate(bpm, ageInMonths(this.data.member.date_of_birth, this.measuredAt));
  });

  protected readonly title = { bp: 'blood pressure', hr: 'heart rate', weight: 'weight' }[this.data.kind];

  protected valid(): boolean {
    if (!this.measuredAt) return false;
    if (this.data.kind === 'bp') return !!this.systolic() && !!this.diastolic();
    if (this.data.kind === 'hr') return !!this.pulse();
    return !!this.weight;
  }

  protected save(): void {
    if (!this.valid() || this.saving()) return;
    const body: Partial<Vital> = { measured_at: this.measuredAt, notes: this.notes || null };
    if (this.auth.manages(this.data.member.id)) body.is_private = this.isPrivate() ? 1 : 0;
    if (this.data.kind === 'bp') {
      body.systolic = Number(this.systolic());
      body.diastolic = Number(this.diastolic());
      body.pulse = this.pulse() ? Number(this.pulse()) : null;
    } else if (this.data.kind === 'hr') {
      body.pulse = Number(this.pulse());
    } else {
      const w = Number(this.weight);
      body.weight_kg = round2(this.imperial ? lbToKg(w) : w);
      // Unless overridden, height_cm / waist_cm are omitted: the server copies the profile's
      // on create, and an edit keeps the values the reading was saved with.
      if (this.customMeasurements()) {
        const waist = this.waist ? Number(this.waist) : null;
        body.height_cm = this.heightCmValue();
        body.waist_cm = waist ? round2(this.imperial ? inToCm(waist) : waist) : null;
      }
    }
    this.saving.set(true);
    this.error.set('');
    const req = this.editing
      ? this.api.updateVital(this.data.vital!.id, body)
      : this.api.createVital({ ...body, family_member_id: this.data.member.id, kind: this.data.kind });
    req.subscribe({
      next: (v) => this.ref.close(v),
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.error ?? 'Could not save the reading.');
      },
    });
  }
}
