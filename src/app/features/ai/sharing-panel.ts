import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ApiService } from '../../core/api.service';
import { AiBucket, AiFamilyUser, AiManagedMember, AiScopeMap } from '../../core/models';
import { AI_BUCKETS, Level, levelOf, withLevel } from './ai-buckets';

type Drafts = Record<string, Record<string, AiScopeMap>>;

function clone(members: AiManagedMember[]): Drafts {
  return Object.fromEntries(members.map((m) => [m.id, structuredClone(m.shares)]));
}

/** What other family members' AI may see about the people this user manages. */
@Component({
  selector: 'app-sharing-panel',
  imports: [MatButtonModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @for (m of managed(); track m.id) {
      <section class="member">
        <header>
          <span class="avatar" [style.background]="m.color || '#0f5c5b'" aria-hidden="true">{{ m.name.charAt(0).toUpperCase() }}</span>
          <div class="who">
            <h3>{{ m.is_you ? 'You' : m.name }}</h3>
            <div class="muted">{{ m.is_you ? 'Your own records' : 'You are ' + m.name + "'s guardian" }}</div>
          </div>
          <div class="presets">
            <button mat-stroked-button type="button" (click)="emergencyForAll(m.id)">
              <mat-icon>emergency</mat-icon> Emergency card for everyone
            </button>
            <button mat-button type="button" (click)="clear(m.id)">Share nothing</button>
          </div>
        </header>

        @if (family().length) {
          <div class="scroll">
            <table>
              <caption class="sr-only">What each person's AI may access about {{ m.name }}</caption>
              <thead>
                <tr>
                  <th scope="col">Whose AI</th>
                  @for (b of buckets; track b.key) {
                    <th scope="col"><mat-icon aria-hidden="true">{{ b.icon }}</mat-icon><span>{{ b.label }}</span></th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (u of family(); track u.user_id) {
                  <tr>
                    <th scope="row">
                      <div class="name">{{ u.name }}</div>
                      @if (!u.ai_enabled) { <div class="muted small">AI not on yet</div> }
                    </th>
                    @for (b of buckets; track b.key) {
                      <td>
                        <mat-select
                          class="cell"
                          [class.set]="level(m.id, u.user_id, b.key) !== 'none'"
                          [value]="level(m.id, u.user_id, b.key)"
                          (selectionChange)="set(m.id, u.user_id, b.key, $event.value)"
                          [attr.aria-label]="b.label + ' for ' + u.name"
                        >
                          <mat-option value="none">None</mat-option>
                          <mat-option value="read">Read</mat-option>
                          @if (!b.readOnly) { <mat-option value="write">Write</mat-option> }
                        </mat-select>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="actions">
            <button mat-flat-button type="button" (click)="save(m)" [disabled]="saving() === m.id">
              Save sharing for {{ m.is_you ? 'you' : m.name }}
            </button>
          </div>
        } @else {
          <p class="muted">Nobody else has a CorgiCare login yet.</p>
        }
      </section>
    } @empty {
      <p class="muted">
        You don't manage anyone's records yet. An admin can link you to your family member, or make
        you a guardian, in Settings → Family access.
      </p>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .member {
        padding: 16px 0 20px;
        border-bottom: 1px solid var(--border-subtle);
      }
      .member:last-child {
        border-bottom: none;
      }
      header {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        margin-bottom: 12px;
      }
      .avatar {
        flex: none;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-weight: 700;
      }
      .who {
        flex: 1 1 160px;
      }
      h3 {
        margin: 0;
        font-size: 1.05rem;
      }
      .presets {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }
      .scroll {
        overflow-x: auto;
      }
      table {
        border-collapse: collapse;
        width: 100%;
        min-width: 720px;
      }
      th,
      td {
        text-align: left;
        padding: 6px 8px;
        border-bottom: 1px solid var(--border-subtle);
        vertical-align: middle;
      }
      thead th {
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--text-secondary);
      }
      thead th mat-icon {
        display: block;
        font-size: 18px;
        width: 18px;
        height: 18px;
        color: var(--brand-primary);
      }
      tbody th {
        font-weight: 600;
        min-width: 120px;
      }
      .small {
        font-size: 0.78rem;
        font-weight: 400;
      }
      .cell {
        min-width: 76px;
        padding: 4px 8px;
        border-radius: 8px;
        border: 1px solid var(--border-subtle);
        font-size: 0.875rem;
      }
      .cell.set {
        background: var(--bg-mint-tint);
        border-color: var(--brand-mint-ring);
        color: var(--brand-primary);
        font-weight: 600;
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        margin-top: 12px;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
      }
    `,
  ],
})
export class SharingPanel {
  private api = inject(ApiService);
  private snackbar = inject(MatSnackBar);

  readonly managed = input.required<AiManagedMember[]>();
  readonly family = input.required<AiFamilyUser[]>();
  readonly saved = output<void>();

  protected readonly buckets = AI_BUCKETS;
  protected readonly drafts = linkedSignal<Drafts>(() => clone(this.managed()));
  protected readonly saving = signal<string | null>(null);

  protected level(memberId: string, userId: string, b: AiBucket): Level {
    return levelOf(this.drafts()[memberId]?.[userId] ?? {}, b);
  }

  protected set(memberId: string, userId: string, b: AiBucket, level: Level): void {
    this.drafts.update((d) => {
      const member = { ...(d[memberId] ?? {}) };
      member[userId] = withLevel(member[userId] ?? {}, b, level);
      return { ...d, [memberId]: member };
    });
  }

  protected emergencyForAll(memberId: string): void {
    for (const u of this.family()) this.set(memberId, u.user_id, 'emergency', 'read');
  }

  protected clear(memberId: string): void {
    this.drafts.update((d) => ({ ...d, [memberId]: {} }));
  }

  protected save(m: AiManagedMember): void {
    this.saving.set(m.id);
    this.api.saveAiShares(m.id, this.drafts()[m.id] ?? {}).subscribe({
      next: () => {
        this.saving.set(null);
        this.snackbar.open(`Sharing saved for ${m.is_you ? 'you' : m.name}.`, 'OK', { duration: 4000 });
        this.saved.emit();
      },
      error: () => this.saving.set(null),
    });
  }
}
