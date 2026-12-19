import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { ApiService } from '../../core/api.service';
import { FamilyMember } from '../../core/models';
import { UnitSystem, cmToIn, inToCm } from '../../core/health-metrics';

export interface MeasurementsDialogData {
  member: FamilyMember;
  units: UnitSystem;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Edits the member's current height and waist, which new weight readings copy. */
@Component({
  selector: 'app-measurements-dialog',
  imports: [FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Update height &amp; waist</h2>
    <mat-dialog-content>
      <form class="dialog-form" (ngSubmit)="save()">
        <p class="muted small intro">
          New weight readings for {{ data.member.name }} record these values. Earlier readings keep the
          ones they were saved with.
        </p>
        @if (imperial) {
          <div class="row2">
            <mat-form-field appearance="outline">
              <mat-label>Height (ft)</mat-label>
              <input matInput type="number" inputmode="numeric" name="hft" [(ngModel)]="heightFt" cdkFocusInitial />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Height (in)</mat-label>
              <input matInput type="number" inputmode="decimal" step="0.5" name="hin" [(ngModel)]="heightIn" />
            </mat-form-field>
          </div>
        } @else {
          <mat-form-field appearance="outline">
            <mat-label>Height</mat-label>
            <input matInput type="number" inputmode="decimal" name="hcm" [(ngModel)]="heightCm" cdkFocusInitial />
            <span matTextSuffix>cm</span>
          </mat-form-field>
        }
        <mat-form-field appearance="outline">
          <mat-label>Waist</mat-label>
          <input matInput type="number" inputmode="decimal" step="0.1" name="waist" [(ngModel)]="waist" />
          <span matTextSuffix>{{ imperial ? 'in' : 'cm' }}</span>
          <mat-hint>Measure at the navel, after breathing out.</mat-hint>
        </mat-form-field>
        @if (error()) {
          <p class="severity-urgent small" role="alert">{{ error() }}</p>
        }
        <button type="submit" hidden></button>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" [disabled]="saving()" (click)="save()">
        {{ saving() ? 'Saving…' : 'Save' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [
    `
      .dialog-form {
        padding-top: 8px;
      }
      .intro {
        margin: 0 0 16px;
      }
      .row2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .small {
        font-size: 0.8rem;
      }
    `,
  ],
})
export class MeasurementsDialog {
  protected data = inject<MeasurementsDialogData>(MAT_DIALOG_DATA);
  private api = inject(ApiService);
  private ref = inject(MatDialogRef<MeasurementsDialog, FamilyMember>);

  protected readonly imperial = this.data.units === 'imperial';
  protected saving = signal(false);
  protected error = signal('');

  protected heightFt: number | null = null;
  protected heightIn: number | null = null;
  protected heightCm: number | null = null;
  protected waist: number | null = null;

  constructor() {
    const { height_cm, waist_cm } = this.data.member;
    if (height_cm != null) {
      if (this.imperial) {
        // Round first so 71.97 in shows as 6 ft 0 in, not 5 ft 12 in.
        const total = round1(cmToIn(height_cm));
        this.heightFt = Math.floor(total / 12);
        this.heightIn = round1(total - this.heightFt * 12);
      } else {
        this.heightCm = round1(height_cm);
      }
    }
    if (waist_cm != null) this.waist = round1(this.imperial ? cmToIn(waist_cm) : waist_cm);
  }

  private heightCmValue(): number | null {
    if (this.imperial) {
      if (!this.heightFt && !this.heightIn) return null;
      return round2(inToCm((this.heightFt ?? 0) * 12 + (this.heightIn ?? 0)));
    }
    return this.heightCm ? round2(Number(this.heightCm)) : null;
  }

  protected save(): void {
    if (this.saving()) return;
    const w = this.waist ? Number(this.waist) : null;
    const body = {
      height_cm: this.heightCmValue(),
      waist_cm: w ? round2(this.imperial ? inToCm(w) : w) : null,
    };
    this.saving.set(true);
    this.error.set('');
    this.api.updateFamilyMember(this.data.member.id, body).subscribe({
      next: (m) => this.ref.close(m),
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.error ?? 'Could not save the measurements.');
      },
    });
  }
}
