import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { ClipboardModule } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ApiService } from '../../core/api.service';
import { AiToken } from '../../core/models';

/** Step-by-step instructions for ChatGPT, Claude and Gemini. */
@Component({
  selector: 'app-connect-guide',
  imports: [ClipboardModule, MatButtonModule, MatIconModule, MatTabsModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="url">
      <span class="url-label">Your CorgiCare AI address</span>
      <div class="url-row">
        <code>{{ mcpUrl() }}</code>
        <button mat-icon-button [cdkCopyToClipboard]="mcpUrl()" (cdkCopyToClipboardCopied)="copied('Address')" matTooltip="Copy address" aria-label="Copy address">
          <mat-icon>content_copy</mat-icon>
        </button>
      </div>
    </div>

    <mat-tab-group mat-stretch-tabs="false" animationDuration="0ms">
      <mat-tab label="ChatGPT">
        <ol class="steps">
          <li>In ChatGPT, open <b>Settings → Apps &amp; Connectors → Advanced</b> and turn on <b>Developer mode</b>.</li>
          <li>Back in <b>Apps &amp; Connectors</b>, choose <b>Create</b>.</li>
          <li>Name it <b>CorgiCare</b>, paste the address above as the <b>MCP server URL</b>, and pick <b>OAuth</b> for authentication.</li>
          <li>CorgiCare opens. Sign in with Google if asked, then choose <b>Allow</b>.</li>
          <li>In a new chat, turn on CorgiCare from the <b>+</b> menu and ask away.</li>
        </ol>
        <p class="aside">Needs a paid ChatGPT plan. ChatGPT asks you to confirm before the AI adds or changes anything.</p>
      </mat-tab>

      <mat-tab label="Claude">
        <h3>Claude on the web, desktop and phone</h3>
        <ol class="steps">
          <li>On claude.ai, open <b>Settings → Connectors</b> and choose <b>Add custom connector</b>.</li>
          <li>Name it <b>CorgiCare</b>, paste the address above and choose <b>Add</b>.</li>
          <li>Choose <b>Connect</b>. CorgiCare opens: sign in with Google if asked, then choose <b>Allow</b>.</li>
          <li>In a chat, turn CorgiCare on from the tools menu. It follows you to the Claude apps.</li>
        </ol>
        <h3>Claude Code</h3>
        <p>Run this, then type <code>/mcp</code> in Claude Code to sign in:</p>
        <div class="cmd">
          <pre>{{ claudeCode() }}</pre>
          <button mat-icon-button [cdkCopyToClipboard]="claudeCode()" (cdkCopyToClipboardCopied)="copied('Command')" matTooltip="Copy" aria-label="Copy command"><mat-icon>content_copy</mat-icon></button>
        </div>
        <p class="aside">Prefer a token? Create one below and add <code>--header "Authorization: Bearer &lt;token&gt;"</code>.</p>
      </mat-tab>

      <mat-tab label="Gemini">
        <p>
          The Gemini app doesn't take custom connectors on personal accounts yet, so use
          <b>Gemini CLI</b>. Create a token below, then run:
        </p>
        <div class="cmd">
          <pre>{{ gemini() }}</pre>
          <button mat-icon-button [cdkCopyToClipboard]="gemini()" (cdkCopyToClipboardCopied)="copied('Command')" matTooltip="Copy" aria-label="Copy command"><mat-icon>content_copy</mat-icon></button>
        </div>
        <p class="aside">Then start <code>gemini</code> and check <code>/mcp</code> lists CorgiCare.</p>
      </mat-tab>
    </mat-tab-group>

    <section class="tokens">
      <h3>Personal tokens</h3>
      <p class="muted">
        For apps that take a pasted token (Claude Code, Gemini CLI). A token works like a password
        with the same access as your AI settings. Keep it private.
      </p>
      @if (fresh(); as t) {
        <div class="fresh" role="status">
          <div><b>Copy your token now.</b> It won't be shown again.</div>
          <div class="url-row">
            <code>{{ t.token }}</code>
            <button mat-icon-button [cdkCopyToClipboard]="t.token!" (cdkCopyToClipboardCopied)="copied('Token')" matTooltip="Copy token" aria-label="Copy token"><mat-icon>content_copy</mat-icon></button>
          </div>
        </div>
      }
      <button mat-stroked-button type="button" (click)="create()" [disabled]="busy()">
        <mat-icon>key</mat-icon> Create a token
      </button>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .url {
        background: var(--bg-mint-tint);
        border-radius: 14px;
        padding: 12px 14px;
        margin-bottom: 8px;
      }
      .url-label {
        font-size: 0.8rem;
        font-weight: 600;
        color: var(--brand-primary);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .url-row {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .url-row code {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
        font-size: 0.95rem;
      }
      h3 {
        margin: 20px 0 4px;
        font-size: 1rem;
      }
      .steps {
        margin: 16px 0 8px;
        padding-left: 1.4em;
        line-height: 1.55;
      }
      .steps li {
        margin-bottom: 6px;
      }
      .aside {
        color: var(--text-secondary);
        font-size: 0.875rem;
      }
      .cmd {
        display: flex;
        align-items: flex-start;
        gap: 4px;
        background: var(--bg-dark-ink);
        color: #e6f2ef;
        border-radius: 12px;
        padding: 10px 6px 10px 14px;
      }
      .cmd pre {
        flex: 1;
        margin: 6px 0;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-size: 0.85rem;
      }
      .cmd button {
        color: #e6f2ef;
      }
      .tokens {
        margin-top: 20px;
        border-top: 1px solid var(--border-subtle);
        padding-top: 4px;
      }
      .fresh {
        background: var(--status-warning-bg);
        color: var(--status-warning-text);
        border-radius: 12px;
        padding: 10px 12px;
        margin: 8px 0 12px;
      }
      .fresh code {
        color: var(--text-primary);
      }
    `,
  ],
})
export class ConnectGuide {
  private api = inject(ApiService);
  private snackbar = inject(MatSnackBar);

  readonly mcpUrl = input.required<string>();
  readonly tokenCreated = output<AiToken>();

  protected readonly fresh = signal<AiToken | null>(null);
  protected readonly busy = signal(false);

  private readonly tokenText = computed(() => this.fresh()?.token ?? '<your token>');

  protected readonly claudeCode = computed(
    () => `claude mcp add --transport http corgicare ${this.mcpUrl()}`,
  );
  protected readonly gemini = computed(
    () =>
      `gemini mcp add --transport http corgicare ${this.mcpUrl()} \\\n  --header "Authorization: Bearer ${this.tokenText()}"`,
  );

  protected create(): void {
    const label = `Personal token · ${new Date().toLocaleDateString()}`;
    this.busy.set(true);
    this.api.createAiToken(label).subscribe({
      next: (t) => {
        this.fresh.set(t);
        this.busy.set(false);
        this.tokenCreated.emit(t);
      },
      error: () => this.busy.set(false),
    });
  }

  protected copied(what: string): void {
    this.snackbar.open(`${what} copied.`, undefined, { duration: 2000 });
  }
}
