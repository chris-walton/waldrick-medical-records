import { Component, ChangeDetectionStrategy, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AppUser, FamilyMember, Guardianship, UserRole } from '../../core/models';

/** Admin-only: who can sign in, which family member they are, and their role. */
@Component({
  selector: 'app-family-access-card',
  imports: [
    DatePipe,
    FormsModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatProgressBarModule,
    MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <mat-card class="access-card">
      <mat-card-header>
        <mat-card-title>
          <span class="title-icon" aria-hidden="true"><mat-icon>vpn_key</mat-icon></span>
          Family access
        </mat-card-title>
        <mat-card-subtitle>
          Invite each family member by their Gmail address. They sign in with Google; anyone not
          listed here is turned away at the door. Turn on AI for people who may connect ChatGPT,
          Claude or Gemini. Guardians choose what other people's AI can see about someone, such
          as parents for a child.
        </mat-card-subtitle>
      </mat-card-header>

      <mat-card-content>
        @if (loading()) {
          <mat-progress-bar mode="indeterminate" />
        } @else {
          <ul class="rows">
            @for (m of members(); track m.id) {
              <li class="row">
                <span class="avatar" [style.background]="m.color || '#0f5c5b'" aria-hidden="true">
                  {{ m.name.charAt(0).toUpperCase() }}
                </span>
                <div class="who">
                  <div class="name">{{ m.name }}</div>
                  @if (userFor(m.id); as u) {
                    <div class="muted meta">
                      {{ u.email }}
                      @if (isSelf(u)) { · you }
                      · {{ u.last_login_at ? 'last in ' + (u.last_login_at | date: 'mediumDate') : 'not signed in yet' }}
                    </div>
                  } @else {
                    <div class="muted meta">No sign-in yet</div>
                  }
                </div>

                <mat-form-field appearance="outline" class="guardians" subscriptSizing="dynamic">
                  <mat-label>Guardians</mat-label>
                  <mat-select multiple [value]="guardiansOf(m.id)" (selectionChange)="setGuardians(m, $event.value)">
                    @for (g of users(); track g.id) {
                      @if (g.family_member_id !== m.id) {
                        <mat-option [value]="g.id">{{ g.family_member_name || g.email }}</mat-option>
                      }
                    }
                  </mat-select>
                </mat-form-field>

                @if (userFor(m.id); as u) {
                  <mat-form-field appearance="outline" class="role" subscriptSizing="dynamic">
                    <mat-label>Role</mat-label>
                    <mat-select [value]="u.role" (selectionChange)="setRole(u, $event.value)" [disabled]="isSelf(u)">
                      <mat-option value="member">Member</mat-option>
                      <mat-option value="admin">Admin</mat-option>
                    </mat-select>
                  </mat-form-field>
                  <mat-slide-toggle [checked]="!!u.ai_enabled" (change)="setAi(u, $event.checked)" [attr.aria-label]="'AI access for ' + u.email">AI</mat-slide-toggle>
                  @if (!isSelf(u)) {
                    @if (confirming() === u.id) {
                      <button mat-flat-button class="danger" (click)="remove(u)">Remove access</button>
                      <button mat-button (click)="confirming.set(null)">Keep</button>
                    } @else {
                      <button mat-icon-button (click)="confirming.set(u.id)" matTooltip="Remove access" [attr.aria-label]="'Remove access for ' + u.email">
                        <mat-icon>person_remove</mat-icon>
                      </button>
                    }
                  }
                } @else {
                  <form class="invite-inline" (ngSubmit)="invite(m.id)">
                    <mat-form-field appearance="outline" subscriptSizing="dynamic">
                      <mat-label>Gmail address</mat-label>
                      <input
                        matInput
                        type="email"
                        [name]="'email-' + m.id"
                        [(ngModel)]="drafts[m.id]"
                        placeholder="name@gmail.com"
                        autocomplete="off"
                      />
                    </mat-form-field>
                    <button mat-flat-button type="submit" [disabled]="!drafts[m.id]?.trim() || busy()">
                      <mat-icon>send</mat-icon> Invite
                    </button>
                  </form>
                }
              </li>
            } @empty {
              <li class="muted empty">Add family members first, then invite them here.</li>
            }
          </ul>

          @if (unlinked().length) {
            <h3 class="section">Not linked to a family member</h3>
            <ul class="rows">
              @for (u of unlinked(); track u.id) {
                <li class="row">
                  <span class="avatar neutral" aria-hidden="true"><mat-icon>person</mat-icon></span>
                  <div class="who">
                    <div class="name">{{ u.email }} @if (isSelf(u)) { <span class="muted">(you)</span> }</div>
                    <div class="muted meta">{{ u.role === 'admin' ? 'Admin' : 'Member' }}</div>
                  </div>
                  <mat-slide-toggle [checked]="!!u.ai_enabled" (change)="setAi(u, $event.checked)" [attr.aria-label]="'AI access for ' + u.email">AI</mat-slide-toggle>
                  <mat-form-field appearance="outline" class="link" subscriptSizing="dynamic">
                    <mat-label>This is…</mat-label>
                    <mat-select (selectionChange)="link(u, $event.value)">
                      @for (m of freeMembers(); track m.id) {
                        <mat-option [value]="m.id">{{ m.name }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                  @if (!isSelf(u)) {
                    @if (confirming() === u.id) {
                      <button mat-flat-button class="danger" (click)="remove(u)">Remove access</button>
                      <button mat-button (click)="confirming.set(null)">Keep</button>
                    } @else {
                      <button mat-icon-button (click)="confirming.set(u.id)" matTooltip="Remove access" [attr.aria-label]="'Remove access for ' + u.email">
                        <mat-icon>person_remove</mat-icon>
                      </button>
                    }
                  }
                </li>
              }
            </ul>
          }
        }
      </mat-card-content>
    </mat-card>
  `,
  styles: [
    `
      .access-card {
        border-radius: 20px;
      }
      mat-card-title {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      mat-card-subtitle {
        margin-top: 6px;
        max-width: 640px;
        line-height: 1.45;
      }
      .title-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        background: var(--status-warning-bg);
        color: var(--status-warning-text);
      }
      .title-icon mat-icon {
        font-size: 20px;
        width: 20px;
        height: 20px;
      }
      .rows {
        list-style: none;
        margin: 8px 0 0;
        padding: 0;
      }
      .row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        padding: 12px 0;
        border-bottom: 1px solid rgba(22, 35, 54, 0.07);
      }
      .row:last-child {
        border-bottom: none;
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
      .avatar.neutral {
        background: var(--bg-mint-tint);
        color: var(--brand-primary);
      }
      .who {
        flex: 1 1 200px;
        min-width: 0;
      }
      .name {
        font-weight: 600;
      }
      .meta {
        font-size: 0.85rem;
        overflow-wrap: anywhere;
      }
      .role {
        width: 140px;
      }
      .link {
        width: 200px;
      }
      .guardians {
        width: 180px;
      }
      .invite-inline {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1 1 320px;
        justify-content: flex-end;
      }
      .invite-inline mat-form-field {
        flex: 1 1 220px;
        max-width: 300px;
      }
      .danger {
        --mat-button-filled-container-color: var(--status-alert-text);
      }
      .section {
        margin: 20px 0 0;
        font-size: 0.95rem;
        color: var(--text-secondary);
      }
      .empty {
        padding: 12px 0;
      }
    `,
  ],
})
export class FamilyAccessCard {
  private api = inject(ApiService);
  private snackbar = inject(MatSnackBar);
  protected readonly auth = inject(AuthService);

  protected members = signal<FamilyMember[]>([]);
  protected users = signal<AppUser[]>([]);
  protected guardians = signal<Guardianship[]>([]);
  protected loading = signal(true);
  protected busy = signal(false);
  protected confirming = signal<string | null>(null);
  protected drafts: Record<string, string> = {};

  protected unlinked = computed(() => this.users().filter((u) => !u.family_member_id));
  protected freeMembers = computed(() =>
    this.members().filter((m) => !this.users().some((u) => u.family_member_id === m.id)),
  );

  constructor() {
    this.load();
  }

  private load(): void {
    forkJoin({
      members: this.api.listFamily(),
      users: this.api.listUsers(),
      guardians: this.api.listGuardians(),
    }).subscribe({
      next: ({ members, users, guardians }) => {
        this.members.set(members);
        this.users.set(users);
        this.guardians.set(guardians);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected userFor(memberId: string): AppUser | undefined {
    return this.users().find((u) => u.family_member_id === memberId);
  }

  protected isSelf(u: AppUser): boolean {
    return u.email === this.auth.identity()?.email;
  }

  protected invite(memberId: string): void {
    const email = this.drafts[memberId]?.trim();
    if (!email) return;
    this.busy.set(true);
    this.api.inviteUser({ email, role: 'member', family_member_id: memberId }).subscribe({
      next: (u) => {
        this.users.update((list) => [...list, u]);
        delete this.drafts[memberId];
        this.busy.set(false);
        this.snackbar.open(`Invited ${u.email}. They can sign in with Google now.`, 'OK', { duration: 5000 });
      },
      error: () => this.busy.set(false),
    });
  }

  protected setRole(u: AppUser, role: UserRole): void {
    this.api.updateUser(u.id, { role }).subscribe({
      next: (updated) => this.replace(updated),
      error: () => this.load(),
    });
  }

  protected setAi(u: AppUser, on: boolean): void {
    this.api.updateUser(u.id, { ai_enabled: on }).subscribe({
      next: (updated) => {
        this.replace(updated);
        this.snackbar.open(
          on ? `${u.email} can now set up AI.` : `AI is off for ${u.email}. Their connected apps stop working now.`,
          'OK',
          { duration: 5000 },
        );
      },
      error: () => this.load(),
    });
  }

  protected guardiansOf(memberId: string): string[] {
    return this.guardians()
      .filter((g) => g.family_member_id === memberId)
      .map((g) => g.user_id);
  }

  protected setGuardians(m: FamilyMember, userIds: string[]): void {
    this.api.setGuardians(m.id, userIds).subscribe({
      next: () => {
        this.guardians.update((list) => [
          ...list.filter((g) => g.family_member_id !== m.id),
          ...userIds.map((user_id) => ({ family_member_id: m.id, user_id })),
        ]);
        // Guardianships decide whose items you can keep private (auth.manages).
        this.auth.load();
      },
      error: () => this.load(),
    });
  }

  protected link(u: AppUser, memberId: string): void {
    this.api.updateUser(u.id, { family_member_id: memberId }).subscribe({
      next: (updated) => {
        this.replace(updated);
        if (this.isSelf(u)) this.auth.load();
      },
    });
  }

  protected remove(u: AppUser): void {
    this.confirming.set(null);
    this.api.removeUser(u.id).subscribe({
      next: () => {
        this.users.update((list) => list.filter((x) => x.id !== u.id));
        this.snackbar.open(`${u.email} can no longer sign in.`, 'OK', { duration: 5000 });
      },
    });
  }

  private replace(updated: AppUser): void {
    this.users.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
  }
}
