import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { ApiService } from '../../core/api.service';
import { FamilyMember } from '../../core/models';
import { UnitSystem, cmToIn, inToCm } from '../../core/health-metrics';

export interface MemberDialogData {
  member?: FamilyMember;
}

@Component({
  selector: 'app-member-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ editing ? 'Edit' : 'Add' }} family member</h2>
    <mat-dialog-content>
      <form class="dialog-form">
        <div class="avatar-picker">
          <div class="avatar-preview" [style.background]="model.color || defaultColor">
            {{ initial }}
          </div>
          <div class="swatches">
            @for (c of colors; track c) {
              <button
                type="button"
                class="swatch"
                [class.selected]="(model.color || defaultColor) === c"
                [style.background]="c"
                [attr.aria-label]="'Choose color ' + c"
                [attr.aria-pressed]="(model.color || defaultColor) === c"
                (click)="model.color = c"
              ></button>
            }
          </div>
        </div>

        <mat-form-field appearance="outline">
          <mat-label>Name</mat-label>
          <input matInput [(ngModel)]="model.name" name="name" required />
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>Relationship</mat-label>
          <mat-select [(ngModel)]="model.relationship" name="relationship">
            <mat-option [value]="null">—</mat-option>
            @for (r of relationships; track r) {
              <mat-option [value]="r">{{ r }}</mat-option>
            }
          </mat-select>
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>Date of birth</mat-label>
          <input matInput type="date" [(ngModel)]="model.date_of_birth" name="dob" />
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>Sex</mat-label>
          <mat-select [(ngModel)]="model.sex" name="sex">
            <mat-option [value]="null">—</mat-option>
            <mat-option value="Female">Female</mat-option>
            <mat-option value="Male">Male</mat-option>
            <mat-option value="Other">Other</mat-option>
          </mat-select>
        </mat-form-field>

        @if (imperial) {
          <div class="height-row">
            <mat-form-field appearance="outline">
              <mat-label>Height (ft)</mat-label>
              <input matInput type="number" inputmode="numeric" [(ngModel)]="heightFt" name="hft" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Height (in)</mat-label>
              <input matInput type="number" inputmode="decimal" step="0.5" [(ngModel)]="heightIn" name="hin" />
            </mat-form-field>
          </div>
        } @else {
          <mat-form-field appearance="outline">
            <mat-label>Height</mat-label>
            <input matInput type="number" inputmode="decimal" [(ngModel)]="heightCm" name="hcm" />
            <span matTextSuffix>cm</span>
          </mat-form-field>
        }

        <mat-form-field appearance="outline">
          <mat-label>Blood type</mat-label>
          <input matInput [(ngModel)]="model.blood_type" name="blood" placeholder="e.g. O+" />
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>Notes</mat-label>
          <textarea matInput rows="2" [(ngModel)]="model.notes" name="notes"></textarea>
        </mat-form-field>
        @if (error()) {
          <p class="severity-urgent" role="alert">{{ error() }}</p>
        }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" [disabled]="!model.name || saving()" (click)="save()">
        {{ saving() ? 'Saving…' : 'Save' }}
      </button>
    </mat-dialog-actions>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [
    `
      .avatar-picker {
        display: flex;
        align-items: center;
        gap: 16px;
        margin-bottom: 4px;
      }
      .avatar-preview {
        width: 56px;
        height: 56px;
        border-radius: 50%;
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 1.6rem;
        font-weight: 500;
        flex: 0 0 auto;
      }
      .swatches {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .swatch {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: none;
        padding: 0;
        cursor: pointer;
        outline: 2px solid transparent;
        outline-offset: 2px;
        transition: transform 0.1s ease, outline-color 0.1s ease;
      }
      .swatch:hover {
        transform: scale(1.12);
      }
      .swatch.selected {
        outline-color: var(--text-primary);
      }
      .height-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
    `,
  ],
})
export class MemberDialog {
  private api = inject(ApiService);
  private ref = inject(MatDialogRef<MemberDialog>);
  private data = inject<MemberDialogData>(MAT_DIALOG_DATA);

  protected readonly relationships = ['Mother', 'Father', 'Child'];
  protected readonly editing = !!this.data.member;
  protected saving = signal(false);
  protected error = signal('');

  /** Avatar swatch palette. First entry is the app-wide default. */
  protected readonly colors = [
    '#0f5c5b', // Crest Teal
    '#162336', // Ink Navy
    '#b8432f', // Deep Coral
    '#9a5612', // Toasted Apricot
    '#137352', // Clinic Green
    '#7a3e78', // Plum
    '#2f5d8a', // Harbor Blue
    '#a8325e', // Rose
    '#1b7a74', // Seafoam Deep
    '#445567', // Slate
  ];
  protected readonly defaultColor = this.colors[0];

  protected model: Partial<FamilyMember> = {
    name: this.data.member?.name ?? '',
    relationship: this.data.member?.relationship ?? null,
    date_of_birth: this.data.member?.date_of_birth ?? null,
    sex: this.data.member?.sex ?? null,
    blood_type: this.data.member?.blood_type ?? null,
    notes: this.data.member?.notes ?? null,
    color: this.data.member?.color ?? null,
  };

  /** Height entry follows the unit choice on the Vitals tab; stored in cm. */
  protected readonly imperial = this.readUnits() === 'imperial';
  protected heightFt: number | null = null;
  protected heightIn: number | null = null;
  protected heightCm: number | null = null;

  constructor() {
    const cm = this.data.member?.height_cm;
    if (cm != null) {
      // Round first so 71.97 in shows as 6 ft 0 in, not 5 ft 12 in.
      const total = Math.round(cmToIn(cm) * 10) / 10;
      this.heightFt = Math.floor(total / 12);
      this.heightIn = Math.round((total - this.heightFt * 12) * 10) / 10;
      this.heightCm = Math.round(cm * 10) / 10;
    }
  }

  private readUnits(): UnitSystem {
    try {
      return localStorage.getItem('wmr.units') === 'metric' ? 'metric' : 'imperial';
    } catch {
      return 'imperial';
    }
  }

  private heightCmValue(): number | null {
    if (this.imperial) {
      if (!this.heightFt && !this.heightIn) return null;
      return Math.round(inToCm((this.heightFt ?? 0) * 12 + (this.heightIn ?? 0)) * 100) / 100;
    }
    return this.heightCm ? Number(this.heightCm) : null;
  }

  /** First letter of the current name, for the live avatar preview. */
  protected get initial(): string {
    return this.model.name?.trim().charAt(0).toUpperCase() || '?';
  }

  protected save(): void {
    if (!this.model.name) return;
    this.saving.set(true);
    this.error.set('');
    const body = { ...this.model, height_cm: this.heightCmValue() };
    const req = this.editing
      ? this.api.updateFamilyMember(this.data.member!.id, body)
      : this.api.createFamilyMember(body);
    req.subscribe({
      next: (m) => this.ref.close(m),
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.error ?? 'Could not save.');
      },
    });
  }
}
