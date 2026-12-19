import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuPanel } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { FamilyMember } from '../../core/models';

export type WidgetTone = 'mint' | 'coral' | 'apricot' | 'rose';

/**
 * Shared chrome for dashboard widgets: icon, title, whose data, a + button to add an
 * entry, and a ⋮ menu to open the full page, reorder or remove. Content is projected.
 */
@Component({
  selector: 'app-widget-frame',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="widget" [attr.aria-labelledby]="widgetId() + '-title'">
      <header>
        <span class="kind-icon tone-{{ tone() }}" aria-hidden="true"><mat-icon>{{ icon() }}</mat-icon></span>
        <div class="titles">
          <h2 [id]="widgetId() + '-title'">{{ title() }}</h2>
          <span class="who"><span class="dot" [style.background]="member().color || '#0f5c5b'" aria-hidden="true"></span>{{ member().name }}</span>
        </div>
        @if (addMenu(); as menu) {
          <button mat-mini-fab class="add" [matMenuTriggerFor]="menu" [matTooltip]="addLabel()" [attr.aria-label]="addLabel() + ' for ' + member().name">
            <mat-icon>add</mat-icon>
          </button>
        } @else {
          <button mat-mini-fab class="add" (click)="add.emit()" [matTooltip]="addLabel()" [attr.aria-label]="addLabel() + ' for ' + member().name">
            <mat-icon>add</mat-icon>
          </button>
        }
        <button mat-icon-button [matMenuTriggerFor]="options" [attr.aria-label]="title() + ' widget options'">
          <mat-icon>more_vert</mat-icon>
        </button>
        <mat-menu #options="matMenu">
          <a mat-menu-item [routerLink]="['/family', member().id]" [queryParams]="{ tab: seeAllTab() }">
            <mat-icon>open_in_new</mat-icon> {{ seeAllLabel() }}
          </a>
          @if (canMoveUp()) {
            <button mat-menu-item (click)="move.emit(-1)"><mat-icon>arrow_back</mat-icon> Move earlier</button>
          }
          @if (canMoveDown()) {
            <button mat-menu-item (click)="move.emit(1)"><mat-icon>arrow_forward</mat-icon> Move later</button>
          }
          <button mat-menu-item (click)="remove.emit()"><mat-icon>visibility_off</mat-icon> Remove from dashboard</button>
        </mat-menu>
      </header>
      <ng-content />
    </article>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .widget {
        background: var(--bg-surface);
        border: 1px solid var(--border-subtle);
        border-radius: 20px;
        padding: 16px 16px 12px;
        height: 100%;
        box-sizing: border-box;
      }
      header {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .kind-icon {
        flex: none;
        width: 38px;
        height: 38px;
        border-radius: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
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
      .titles {
        flex: 1;
        min-width: 0;
      }
      h2 {
        margin: 0;
        font-size: 1.05rem;
        line-height: 1.2;
      }
      .who {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 0.82rem;
        color: var(--text-secondary);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
      }
      .add {
        --mat-fab-small-container-color: var(--brand-primary);
        --mat-fab-small-foreground-color: #fff;
        box-shadow: none;
      }
    `,
  ],
})
export class WidgetFrame {
  readonly widgetId = input.required<string>();
  readonly title = input.required<string>();
  readonly icon = input.required<string>();
  readonly tone = input<WidgetTone>('mint');
  readonly member = input.required<FamilyMember>();
  readonly addLabel = input.required<string>();
  /** When set, + opens this menu (several things to add) instead of emitting `add`. */
  readonly addMenu = input<MatMenuPanel | null>(null);
  /** Family detail tab the "see all" link opens. */
  readonly seeAllTab = input('vitals');
  readonly seeAllLabel = input('See all vitals');
  readonly canMoveUp = input(false);
  readonly canMoveDown = input(false);

  readonly add = output<void>();
  readonly remove = output<void>();
  readonly move = output<-1 | 1>();
}
