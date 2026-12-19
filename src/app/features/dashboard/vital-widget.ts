import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { DashboardWidget, FamilyMember, Vital } from '../../core/models';
import {
  BpStandard,
  Result,
  TONE_COLOR,
  UnitSystem,
  ageInMonths,
  biologicalSex,
  bmi,
  classifyBmi,
  classifyBp,
  classifyHeartRate,
  isClassified,
  kgToLb,
} from '../../core/health-metrics';
import { ChartSeries, TrendChart } from '../vitals/trend-chart';
import { VitalDialog, VitalDialogData } from '../vitals/vital-dialog';
import { readPref, writePref } from '../vitals/prefs';
import { WidgetFrame, WidgetTone } from './widget-frame';

type Range = '30' | '90' | '365' | 'all';

const RANGES: { value: Range; label: string; long: string }[] = [
  { value: '30', label: '1M', long: 'last month' },
  { value: '90', label: '3M', long: 'last 3 months' },
  { value: '365', label: '1Y', long: 'last year' },
  { value: 'all', label: 'All', long: 'all time' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SYS_COLOR = '#2a78d6';
const DIA_COLOR = '#eb6834';
const WEIGHT_COLOR = '#0f5c5b';
const HR_COLOR = '#c2417a';

const META: Record<'bp' | 'weight' | 'hr', { title: string; noun: string; icon: string; tone: WidgetTone }> = {
  bp: { title: 'Blood pressure', noun: 'blood pressure', icon: 'favorite', tone: 'coral' },
  weight: { title: 'Weight', noun: 'weight', icon: 'monitor_weight', tone: 'mint' },
  hr: { title: 'Heart rate', noun: 'heart rate', icon: 'monitor_heart', tone: 'rose' },
};

/** measured_at is wall-clock without a zone; treat it as UTC so it never shifts. */
const toMs = (at: string) => Date.parse(`${at}:00Z`);

function fmtAt(at: string): string {
  const [date, time] = at.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const thisYear = new Date().getFullYear() === y;
  return `${MONTHS[m - 1]} ${d}${thisYear ? '' : `, ${y}`} · ${time}`;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * A dashboard card for one family member's blood pressure, heart rate or weight: the latest
 * reading, its category, a small trend chart with quick date ranges, and a + button
 * to log a new reading.
 */
@Component({
  selector: 'app-vital-widget',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, TrendChart, WidgetFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-widget-frame
      [widgetId]="widget().id"
      [title]="meta().title"
      [icon]="meta().icon"
      [tone]="meta().tone"
      [member]="member()"
      [addLabel]="'Log ' + meta().noun"
      [canMoveUp]="canMoveUp()"
      [canMoveDown]="canMoveDown()"
      (add)="log()"
      (remove)="remove.emit()"
      (move)="move.emit($event)"
    >
      @if (!loaded()) {
        <div class="skeleton" aria-hidden="true"></div>
      } @else if (failed()) {
        <div class="empty">
          <p>Couldn't load {{ firstName() }}'s {{ meta().noun }} readings.</p>
          <button mat-stroked-button (click)="reload()"><mat-icon>refresh</mat-icon> Try again</button>
        </div>
      } @else if (!readings().length) {
        <div class="empty">
          <p>No {{ meta().noun }} readings for {{ firstName() }} yet.</p>
          <button mat-stroked-button (click)="log()"><mat-icon>add</mat-icon> Log the first one</button>
        </div>
      } @else {
        <div class="latest">
          <div class="value">
            @if (isBp()) {
              <span class="big">{{ latest()!.systolic }}/{{ latest()!.diastolic }}</span><span class="unit">mmHg</span>
            } @else if (isHr()) {
              <span class="big">{{ latest()!.pulse }}</span><span class="unit">bpm</span>
            } @else {
              <span class="big">{{ weightText(latest()!.weight_kg!) }}</span><span class="unit">{{ units() === 'imperial' ? 'lb' : 'kg' }}</span>
            }
          </div>
          <div class="meta">
            <span>{{ fmtAt(latest()!.measured_at) }}</span>
            @if (isBp() && latest()!.pulse) { <span>· Pulse {{ latest()!.pulse }}</span> }
            @if (isHr() && latest()!.kind === 'bp') { <span>· with blood pressure</span> }
          </div>
          @if (category(); as c) {
            <span class="chip" [style.--tone]="toneColor[c.tone]">
              <span class="chip-dot" aria-hidden="true"></span>{{ c.label }}
            </span>
          }
        </div>

        <div class="range-row">
          <mat-button-toggle-group
            hideSingleSelectionIndicator
            [value]="range()"
            (change)="setRange($event.value)"
            aria-label="Date range"
            class="ranges"
          >
            @for (r of ranges; track r.value) {
              <mat-button-toggle [value]="r.value" [attr.aria-label]="r.long">{{ r.label }}</mat-button-toggle>
            }
          </mat-button-toggle-group>
          <span class="summary">{{ summary() }}</span>
        </div>

        @if (series()[0].points.length) {
          <app-trend-chart
            [series]="series()"
            [height]="160"
            [unit]="unit()"
            [decimals]="isWeight() ? 1 : 0"
            [ariaLabel]="meta().title + ' trend for ' + member().name"
          />
        } @else {
          <p class="none-in-range">No readings in the {{ rangeLong() }}.</p>
        }
      }
    </app-widget-frame>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .latest {
        margin: 14px 0 10px;
      }
      .value {
        display: flex;
        align-items: baseline;
        gap: 6px;
      }
      .big {
        font-family: var(--font-display);
        font-size: 2.3rem;
        font-weight: 700;
        line-height: 1;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
      }
      .unit {
        color: var(--text-secondary);
        font-weight: 600;
      }
      .meta {
        margin-top: 4px;
        font-size: 0.85rem;
        color: var(--text-secondary);
      }
      .chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-top: 8px;
        padding: 3px 10px;
        border-radius: 999px;
        font-size: 0.8rem;
        font-weight: 600;
        background: color-mix(in srgb, var(--tone) 14%, white);
        color: color-mix(in srgb, var(--tone) 70%, black);
      }
      .chip-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--tone);
      }
      .range-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px 12px;
        margin-bottom: 4px;
      }
      .ranges {
        --mat-button-toggle-height: 30px;
        font-size: 0.8rem;
      }
      .summary {
        font-size: 0.82rem;
        color: var(--text-secondary);
      }
      .empty {
        padding: 20px 0 8px;
        color: var(--text-secondary);
      }
      .empty p {
        margin: 0 0 12px;
      }
      .none-in-range {
        color: var(--text-muted);
        font-size: 0.9rem;
        margin: 24px 0;
        text-align: center;
      }
      .skeleton {
        height: 230px;
        margin-top: 12px;
        border-radius: 12px;
        background: var(--bg-mint-tint);
      }
    `,
  ],
})
export class VitalWidget {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);

  readonly widget = input.required<DashboardWidget>();
  readonly member = input.required<FamilyMember>();
  readonly canMoveUp = input(false);
  readonly canMoveDown = input(false);
  readonly remove = output<void>();
  readonly move = output<-1 | 1>();

  protected readonly ranges = RANGES;
  protected readonly toneColor = TONE_COLOR;
  protected readonly fmtAt = fmtAt;

  protected readonly units = signal<UnitSystem>(readPref<UnitSystem>('wmr.units', 'imperial'));
  private readonly bpStandard = signal<BpStandard>(readPref<BpStandard>('wmr.bpStandard', 'aha'));
  protected readonly range = signal<Range>('90');
  protected readonly readings = signal<Vital[]>([]);
  protected readonly loaded = signal(false);
  protected readonly failed = signal(false);

  private readonly kind = computed(() => this.widget().type as 'bp' | 'weight' | 'hr');
  protected readonly meta = computed(() => META[this.kind()]);
  protected readonly isBp = computed(() => this.kind() === 'bp');
  protected readonly isHr = computed(() => this.kind() === 'hr');
  protected readonly isWeight = computed(() => this.kind() === 'weight');
  protected readonly unit = computed(() =>
    this.isBp() ? 'mmHg' : this.isHr() ? 'bpm' : this.units() === 'imperial' ? 'lb' : 'kg',
  );
  protected readonly firstName = computed(() => this.member().name.split(/\s+/)[0]);
  protected readonly latest = computed(() => this.readings().at(-1) ?? null);
  protected readonly rangeLong = computed(() => RANGES.find((r) => r.value === this.range())!.long);

  constructor() {
    effect(() => {
      const w = this.widget();
      this.range.set(readPref<Range>(`wmr.widget.${w.id}.range`, '90'));
      this.reload();
    });
  }

  protected reload(): void {
    const w = this.widget();
    // Heart rate also comes from the pulse logged with blood pressure readings.
    const kind = this.kind();
    this.api.listVitals(w.member_id, kind === 'hr' ? undefined : kind).subscribe({
      next: (rows) => {
        this.readings.set(kind === 'hr' ? rows.filter((v) => (v.kind === 'hr' || v.kind === 'bp') && v.pulse != null) : rows);
        this.failed.set(false);
        this.loaded.set(true);
      },
      error: () => {
        this.failed.set(true);
        this.loaded.set(true);
      },
    });
  }

  protected setRange(r: Range): void {
    this.range.set(r);
    writePref(`wmr.widget.${this.widget().id}.range`, r);
  }

  private inRange = computed(() => {
    const all = this.readings();
    const r = this.range();
    if (r === 'all' || !all.length) return all;
    // The window ends at the newest reading, so older data still shows something.
    const end = Math.max(Date.now(), toMs(all.at(-1)!.measured_at));
    const start = end - Number(r) * 864e5;
    return all.filter((v) => toMs(v.measured_at) >= start);
  });

  private ageAt = (at: string) => ageInMonths(this.member().date_of_birth, at);

  protected weightText(kg: number): string {
    return (this.units() === 'imperial' ? kgToLb(kg) : kg).toFixed(1);
  }

  /** Height for BMI: the reading's own, then the profile, then the latest earlier reading's. */
  private heightFor(v: Vital): number | null {
    if (v.height_cm != null) return v.height_cm;
    if (this.member().height_cm != null) return this.member().height_cm;
    const earlier = this.readings().filter((r) => r.height_cm != null && r.measured_at <= v.measured_at).at(-1);
    return earlier?.height_cm ?? null;
  }

  protected readonly category = computed(() => {
    const v = this.latest();
    if (!v) return null;
    let res: Result;
    if (this.isHr()) {
      res = classifyHeartRate(v.pulse!, this.ageAt(v.measured_at));
    } else if (this.isBp()) {
      res = classifyBp(v.systolic!, v.diastolic!, this.ageAt(v.measured_at), this.bpStandard());
    } else {
      const h = this.heightFor(v);
      if (!h) return null;
      res = classifyBmi(bmi(v.weight_kg!, h), this.ageAt(v.measured_at), biologicalSex(this.member().sex));
      if (isClassified(res)) return { ...res, label: `BMI ${bmi(v.weight_kg!, h).toFixed(1)} · ${res.label}` };
    }
    return isClassified(res) ? res : null;
  });

  /** One line under the range toggles: average BP or pulse, or weight change, over the range. */
  protected readonly summary = computed(() => {
    const rows = this.inRange();
    if (!rows.length) return '';
    const n = rows.length === 1 ? '1 reading' : `${rows.length} readings`;
    if (this.isHr()) {
      const ps = rows.map((r) => r.pulse!);
      return `Avg ${Math.round(avg(ps))} · ${Math.min(...ps)}–${Math.max(...ps)} bpm · ${n}`;
    }
    if (this.isBp()) {
      const s = Math.round(avg(rows.map((r) => r.systolic!)));
      const d = Math.round(avg(rows.map((r) => r.diastolic!)));
      return `Avg ${s}/${d} · ${n}`;
    }
    if (rows.length < 2) return n;
    const delta = rows.at(-1)!.weight_kg! - rows[0].weight_kg!;
    const shown = this.units() === 'imperial' ? kgToLb(Math.abs(delta)) : Math.abs(delta);
    const unit = this.units() === 'imperial' ? 'lb' : 'kg';
    if (shown < 0.05) return `No change · ${n}`;
    return `${delta < 0 ? '▼' : '▲'} ${shown.toFixed(1)} ${unit} · ${n}`;
  });

  protected readonly series = computed<ChartSeries[]>(() => {
    const rows = this.inRange();
    if (this.isHr()) {
      return [{ key: 'hr', label: 'Heart rate', color: HR_COLOR, points: rows.map((v) => ({ t: toMs(v.measured_at), v: v.pulse! })) }];
    }
    if (this.isBp()) {
      return [
        { key: 'sys', label: 'Systolic', color: SYS_COLOR, points: rows.map((v) => ({ t: toMs(v.measured_at), v: v.systolic!, note: v.pulse ? `Pulse ${v.pulse} bpm` : undefined })) },
        { key: 'dia', label: 'Diastolic', color: DIA_COLOR, points: rows.map((v) => ({ t: toMs(v.measured_at), v: v.diastolic! })) },
      ];
    }
    const imperial = this.units() === 'imperial';
    return [
      {
        key: 'weight',
        label: 'Weight',
        color: WEIGHT_COLOR,
        points: rows.map((v) => ({ t: toMs(v.measured_at), v: imperial ? kgToLb(v.weight_kg!) : v.weight_kg! })),
      },
    ];
  });

  protected log(): void {
    const data: VitalDialogData = {
      kind: this.kind(),
      member: this.member(),
      units: this.units(),
      showInsights: true,
      bpStandard: this.bpStandard(),
    };
    this.dialog
      .open(VitalDialog, { data, width: '520px' })
      .afterClosed()
      .subscribe((saved) => saved && this.reload());
  }
}
