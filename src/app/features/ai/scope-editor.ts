import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { AiBucket, AiScopeMap } from '../../core/models';
import { AI_BUCKETS, Level, allAt, levelOf, withLevel } from './ai-buckets';

/** Pick None / Read / Write for each data area, with quick "all" buttons on top. */
@Component({
  selector: 'app-scope-editor',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="quick" role="group" aria-label="Quick choices">
      <button mat-flat-button type="button" (click)="scopes.set(allAt('write'))" [class.on]="isAll('write')">
        <mat-icon>edit_note</mat-icon> Read &amp; write all
      </button>
      <button mat-stroked-button type="button" (click)="scopes.set(allAt('read'))" [class.on]="isAll('read')">
        <mat-icon>visibility</mat-icon> Read all
      </button>
      <button mat-button type="button" (click)="scopes.set({})">Clear</button>
    </div>

    <ul class="areas">
      @for (b of buckets; track b.key) {
        <li class="area">
          <span class="icon" aria-hidden="true"><mat-icon>{{ b.icon }}</mat-icon></span>
          <div class="text">
            <div class="label" [id]="'area-' + b.key">{{ b.label }}</div>
            <div class="hint">
              {{ b.hint }}
              @if (b.readOnly) { <span class="ro">Read only.</span> }
            </div>
          </div>
          <mat-button-toggle-group
            hideSingleSelectionIndicator
            [value]="level(b.key)"
            (change)="set(b.key, $event.value)"
            [attr.aria-labelledby]="'area-' + b.key"
            [disabled]="disabled()"
          >
            <mat-button-toggle value="none">None</mat-button-toggle>
            <mat-button-toggle value="read">Read</mat-button-toggle>
            @if (!b.readOnly) {
              <mat-button-toggle value="write">Write</mat-button-toggle>
            }
          </mat-button-toggle-group>
        </li>
      }
    </ul>
    @if (showWriteNote()) {
      <p class="note">
        <mat-icon aria-hidden="true">info</mat-icon>
        Write lets the AI add and edit entries. It can never delete anything; that stays in CorgiCare.
      </p>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .quick {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 8px;
      }
      .quick .on {
        outline: 3px solid var(--brand-mint-ring);
        outline-offset: 1px;
      }
      .areas {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .area {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-wrap: wrap;
        padding: 14px 0;
        border-bottom: 1px solid var(--border-subtle);
      }
      .area:last-child {
        border-bottom: none;
      }
      .icon {
        flex: none;
        width: 40px;
        height: 40px;
        border-radius: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--bg-mint-tint);
        color: var(--brand-primary);
      }
      .text {
        flex: 1 1 220px;
        min-width: 0;
      }
      .label {
        font-weight: 600;
      }
      .hint {
        color: var(--text-secondary);
        font-size: 0.875rem;
        line-height: 1.4;
      }
      .ro {
        color: var(--text-muted);
      }
      mat-button-toggle-group {
        flex: none;
        margin-left: auto;
      }
      .note {
        display: flex;
        gap: 8px;
        align-items: flex-start;
        margin: 12px 0 0;
        color: var(--text-secondary);
        font-size: 0.875rem;
      }
      .note mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
        color: var(--brand-primary);
      }
    `,
  ],
})
export class ScopeEditor {
  readonly scopes = model.required<AiScopeMap>();
  readonly disabled = input(false);
  readonly showWriteNote = input(true);

  protected readonly buckets = AI_BUCKETS;
  protected readonly allAt = allAt;

  protected level(key: AiBucket): Level {
    return levelOf(this.scopes(), key);
  }

  protected set(key: AiBucket, level: Level): void {
    this.scopes.set(withLevel(this.scopes(), key, level));
  }

  protected isAll(level: 'read' | 'write'): boolean {
    const target = allAt(level);
    return AI_BUCKETS.every((b) => this.scopes()[b.key] === target[b.key]);
  }
}
