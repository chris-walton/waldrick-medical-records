import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuthService } from '../core/auth.service';

/** Who can see a private item, for hints and tooltips. */
const PRIVATE_HINT =
  'Only this person and their guardians can see it. The rest of the family, admins included, and their AI apps can’t.';

/**
 * "Keep private" switch for a dialog. Shown only when the signed-in user manages the
 * member (it's them, or they're a guardian), since only they may make items private.
 */
@Component({
  selector: 'app-private-toggle',
  imports: [MatSlideToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (allowed()) {
      <div class="private-toggle">
        <mat-slide-toggle [checked]="checked()" (change)="checked.set($event.checked)">
          Keep private
        </mat-slide-toggle>
        <p class="muted hint">{{ hint }}</p>
      </div>
    }
  `,
  styles: [
    `
      .private-toggle {
        margin: 0 0 16px;
      }
      .hint {
        margin: 4px 0 0;
        font-size: 0.8rem;
      }
    `,
  ],
})
export class PrivateToggle {
  private auth = inject(AuthService);
  readonly memberId = input<string | null | undefined>(null);
  readonly checked = model(false);
  protected readonly allowed = computed(() => this.auth.manages(this.memberId()));
  protected readonly hint = PRIVATE_HINT;
}

/** Lock shown next to a private item in a list. */
@Component({
  selector: 'app-private-badge',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<mat-icon
    class="private-badge"
    [matTooltip]="tooltip"
    aria-hidden="false"
    aria-label="Private"
    role="img"
    >lock</mat-icon
  >`,
  styles: [
    `
      :host {
        display: inline-flex;
        vertical-align: middle;
      }
      .private-badge {
        font-size: 16px;
        width: 16px;
        height: 16px;
        margin-left: 4px;
        color: var(--text-muted, currentColor);
      }
    `,
  ],
})
export class PrivateBadge {
  protected readonly tooltip = `Private. ${PRIVATE_HINT}`;
}
