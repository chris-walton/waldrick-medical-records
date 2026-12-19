import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { FamilyMember, Vital, VitalKind } from '../../core/models';
import {
  BP_LEVELS,
  BpStandard,
  BmiResult,
  Result,
  TONE_COLOR,
  UnitSystem,
  adultWeightBands,
  ageInMonths,
  biologicalSex,
  bmi,
  bpLevel,
  classifyBmi,
  classifyBp,
  classifyHeartRate,
  heartRateRange,
  classifyWaist,
  classifyWaistToHeight,
  formatHeight,
  formatLength,
  formatWeight,
  isClassified,
  kgToLb,
  usesAdultBpStandard,
} from '../../core/health-metrics';
import { ChartBand, ChartRefLine, ChartSeries, TrendChart } from './trend-chart';
import { VitalDialog, VitalDialogData } from './vital-dialog';
import { MeasurementsDialog, MeasurementsDialogData } from './measurements-dialog';
import { ConfirmDialog } from '../../shared/confirm-dialog';

type Range = '30' | '90' | '365' | 'all';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SYS_COLOR = '#2a78d6';
const DIA_COLOR = '#eb6834';
const HR_COLOR = '#e87ba4';

/** measured_at is wall-clock without a zone; treat it as UTC so it never shifts. */
const toMs = (at: string) => Date.parse(`${at}:00Z`);

function fmtAt(at: string): string {
  const [date, time] = at.split('T');
  const [y, m, d] = date.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y} · ${time}`;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function readPref<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: preference just won't persist */
  }
}

interface WeightRow {
  v: Vital;
  heightCm: number | null;
  bmi: BmiResult | null;
  bmiNote: string | null;
}

/**
 * Blood pressure and weight trends for one family member. Classification
 * (hypertension stage, BMI class, waist risk) is opt-in per section via a toggle,
 * remembered per member on this device.
 */
@Component({
  selector: 'app-vitals-panel',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatSlideToggleModule,
    MatTooltipModule,
    TrendChart,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vitals-panel.html',
  styleUrl: './vitals-panel.scss',
})
export class VitalsPanel {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);

  readonly member = input.required<FamilyMember>();
  /** Emits the saved member after height or waist changes. */
  readonly memberChange = output<FamilyMember>();

  protected readonly toneColor = TONE_COLOR;
  protected readonly sysColor = SYS_COLOR;
  protected readonly diaColor = DIA_COLOR;
  protected readonly fmtAt = fmtAt;

  protected vitals = signal<Vital[]>([]);
  protected loaded = signal(false);
  protected range = signal<Range>(readPref<Range>('wmr.vitals.range', '90'));
  protected units = signal<UnitSystem>(readPref<UnitSystem>('wmr.units', 'imperial'));
  protected bpInsights = signal(true);
  protected weightInsights = signal(false);
  protected hrInsights = signal(true);
  /** US (AHA/ACC) or European (ESC) blood pressure scale. Household-wide, per device. */
  protected bpStandard = signal<BpStandard>(readPref<BpStandard>('wmr.bpStandard', 'aha'));
  protected bpLevels = computed(() => BP_LEVELS[this.bpStandard()]);

  constructor() {
    effect(() => {
      const m = this.member();
      this.bpInsights.set(readPref<string>(`wmr.vitals.${m.id}.bpInsights`, 'on') === 'on');
      this.weightInsights.set(readPref<string>(`wmr.vitals.${m.id}.weightInsights`, 'off') === 'on');
      this.hrInsights.set(readPref<string>(`wmr.vitals.${m.id}.hrInsights`, 'on') === 'on');
      this.reload();
    });
  }

  private reload(): void {
    this.api.listVitals(this.member().id).subscribe((v) => {
      this.vitals.set(v);
      this.loaded.set(true);
    });
  }

  // ------------------------------------------------------------ preferences

  protected setRange(r: Range): void {
    this.range.set(r);
    writePref('wmr.vitals.range', r);
  }
  protected setUnits(u: UnitSystem): void {
    this.units.set(u);
    writePref('wmr.units', u);
  }
  protected setBpInsights(on: boolean): void {
    this.bpInsights.set(on);
    writePref(`wmr.vitals.${this.member().id}.bpInsights`, on ? 'on' : 'off');
  }
  protected setBpStandard(standard: BpStandard): void {
    this.bpStandard.set(standard);
    writePref('wmr.bpStandard', standard);
  }
  protected setHrInsights(on: boolean): void {
    this.hrInsights.set(on);
    writePref(`wmr.vitals.${this.member().id}.hrInsights`, on ? 'on' : 'off');
  }
  protected setWeightInsights(on: boolean): void {
    this.weightInsights.set(on);
    writePref(`wmr.vitals.${this.member().id}.weightInsights`, on ? 'on' : 'off');
  }

  // ------------------------------------------------------------ filtering

  private inRange = computed(() => {
    const r = this.range();
    const all = this.vitals();
    if (r === 'all' || all.length === 0) return all;
    // Window ends at the newest reading so old data still shows something useful.
    const end = Math.max(Date.now(), ...all.map((v) => toMs(v.measured_at)));
    const start = end - Number(r) * 864e5;
    return all.filter((v) => toMs(v.measured_at) >= start);
  });

  private ageAt = (at: string) => ageInMonths(this.member().date_of_birth, at);
  protected sex = computed(() => biologicalSex(this.member().sex));

  // ------------------------------------------------------------ blood pressure

  protected allBp = computed(() => this.vitals().filter((v) => v.kind === 'bp'));
  protected bp = computed(() => this.inRange().filter((v) => v.kind === 'bp'));
  protected bpDesc = computed(() => [...this.bp()].reverse());
  protected latestBp = computed(() => this.allBp().at(-1) ?? null);

  protected bpAverage = computed(() => {
    const rows = this.bp();
    if (!rows.length) return null;
    const pulses = rows.map((r) => r.pulse).filter((p): p is number => p != null);
    return {
      systolic: Math.round(avg(rows.map((r) => r.systolic!))),
      diastolic: Math.round(avg(rows.map((r) => r.diastolic!))),
      pulse: pulses.length ? Math.round(avg(pulses)) : null,
      count: rows.length,
    };
  });

  protected bpClass(v: Vital): Result {
    return classifyBp(v.systolic!, v.diastolic!, this.ageAt(v.measured_at), this.bpStandard());
  }

  protected bpAverageClass = computed(() => {
    const a = this.bpAverage();
    const latest = this.latestBp();
    if (!a || !latest) return null;
    return classifyBp(a.systolic, a.diastolic, this.ageAt(latest.measured_at), this.bpStandard());
  });

  /** Index into the active scale for the marker, or -1 when unclassified or not on it (teens). */
  protected bpScaleIndex = computed(() => {
    const a = this.bpAverage();
    const c = this.bpAverageClass();
    const latest = this.latestBp();
    if (!a || !latest || !isClassified(c)) return -1;
    if (!usesAdultBpStandard(this.ageAt(latest.measured_at))) return -1;
    const key = bpLevel(a.systolic, a.diastolic, this.bpStandard()).key;
    return this.bpLevels().findIndex((l) => l.key === key);
  });

  protected bpSeries = computed<ChartSeries[]>(() => {
    const rows = this.bp();
    const insights = this.bpInsights();
    const color = (v: Vital, fallback: string) => {
      if (!insights) return fallback;
      const c = this.bpClass(v);
      return isClassified(c) ? TONE_COLOR[c.tone] : fallback;
    };
    const note = (v: Vital) => {
      const parts: string[] = [];
      if (insights) {
        const c = this.bpClass(v);
        if (isClassified(c)) parts.push(c.label);
      }
      if (v.pulse) parts.push(`Pulse ${v.pulse} bpm`);
      return parts.join(' · ') || undefined;
    };
    return [
      {
        key: 'sys',
        label: 'Systolic',
        color: SYS_COLOR,
        points: rows.map((v) => ({ t: toMs(v.measured_at), v: v.systolic!, color: color(v, SYS_COLOR), note: note(v) })),
      },
      {
        key: 'dia',
        label: 'Diastolic',
        color: DIA_COLOR,
        points: rows.map((v) => ({ t: toMs(v.measured_at), v: v.diastolic!, color: color(v, DIA_COLOR) })),
      },
    ];
  });

  protected bpRefLines = computed<ChartRefLine[]>(() => {
    if (!this.bpInsights()) return [];
    const latest = this.latestBp();
    if (latest && !isClassified(this.bpClass(latest))) return [];
    // Where each guideline starts calling it hypertension.
    const adult = !latest || usesAdultBpStandard(this.ageAt(latest.measured_at));
    if (adult && this.bpStandard() === 'esc') {
      return [
        { v: 140, label: '140 systolic: hypertension (ESC)' },
        { v: 90, label: '90 diastolic: hypertension (ESC)' },
      ];
    }
    return [
      { v: 130, label: '130 systolic: stage 1' },
      { v: 80, label: '80 diastolic: stage 1' },
    ];
  });

  // ------------------------------------------------------------ heart rate

  /** Heart rate comes from standalone 'hr' readings and from the pulse on BP readings. */
  private isHr = (v: Vital) => v.pulse != null && (v.kind === 'hr' || v.kind === 'bp');
  protected allHr = computed(() => this.vitals().filter(this.isHr));
  protected hr = computed(() => this.inRange().filter(this.isHr));
  protected hrDesc = computed(() => [...this.hr()].reverse());
  protected latestHr = computed(() => this.allHr().at(-1) ?? null);

  protected hrClass(v: Vital) {
    return classifyHeartRate(v.pulse!, this.ageAt(v.measured_at));
  }

  protected hrStats = computed(() => {
    const rows = this.hr();
    if (!rows.length) return null;
    const bpms = rows.map((r) => r.pulse!);
    return { avg: Math.round(avg(bpms)), min: Math.min(...bpms), max: Math.max(...bpms), count: rows.length };
  });

  protected hrAverageClass = computed(() => {
    const st = this.hrStats();
    const latest = this.latestHr();
    if (!st || !latest) return null;
    return classifyHeartRate(st.avg, this.ageAt(latest.measured_at));
  });

  protected hrSeries = computed<ChartSeries[]>(() => {
    const insights = this.hrInsights();
    return [
      {
        key: 'hr',
        label: 'Heart rate',
        color: HR_COLOR,
        points: this.hr().map((v) => {
          const c = this.hrClass(v);
          const parts = insights ? [c.label] : [];
          if (v.kind === 'bp') parts.push(`With BP ${v.systolic}/${v.diastolic}`);
          return {
            t: toMs(v.measured_at),
            v: v.pulse!,
            color: insights ? TONE_COLOR[c.tone] : undefined,
            note: parts.join(' · ') || undefined,
          };
        }),
      },
    ];
  });

  /** Normal resting range for the member's current age, shaded on the chart. */
  protected hrBands = computed<ChartBand[]>(() => {
    const latest = this.latestHr();
    if (!this.hrInsights() || !latest) return [];
    const { min, max } = heartRateRange(this.ageAt(latest.measured_at));
    return [{ min, max, color: TONE_COLOR.good, label: `Normal resting ${min}–${max}` }];
  });

  // ------------------------------------------------------------ weight

  protected allWeight = computed(() => this.vitals().filter((v) => v.kind === 'weight'));

  /** Every weight reading with its effective height and BMI classification. */
  private weightRowsAll = computed<WeightRow[]>(() => {
    const member = this.member();
    const sex = this.sex();
    let lastHeight: number | null = null;
    return this.allWeight().map((v) => {
      // A reading's own height wins, then the profile (the current height), then the most
      // recent earlier reading's height for members with no profile height.
      if (v.height_cm != null) lastHeight = v.height_cm;
      const heightCm = v.height_cm ?? member.height_cm ?? lastHeight;
      if (!heightCm) return { v, heightCm: null, bmi: null, bmiNote: 'Set a height to see BMI.' };
      const res = classifyBmi(bmi(v.weight_kg!, heightCm), this.ageAt(v.measured_at), sex);
      return isClassified(res)
        ? { v, heightCm, bmi: res as BmiResult, bmiNote: null }
        : { v, heightCm, bmi: null, bmiNote: res.reason };
    });
  });

  protected weightRows = computed(() => {
    const ids = new Set(this.inRange().map((v) => v.id));
    return this.weightRowsAll().filter((r) => ids.has(r.v.id));
  });
  protected weightRowsDesc = computed(() => [...this.weightRows()].reverse());
  protected latestWeight = computed(() => this.weightRowsAll().at(-1) ?? null);

  private displayWeight = (kg: number) => (this.units() === 'imperial' ? kgToLb(kg) : kg);
  protected weightUnit = computed(() => (this.units() === 'imperial' ? 'lb' : 'kg'));
  protected fmtWeight = (kg: number) => formatWeight(kg, this.units());
  protected fmtHeight = (cm: number) => formatHeight(cm, this.units());
  protected fmtLength = (cm: number) => formatLength(cm, this.units());

  protected weightStats = computed(() => {
    const rows = this.weightRows();
    if (!rows.length) return null;
    const kgs = rows.map((r) => r.v.weight_kg!);
    const change = kgs[kgs.length - 1] - kgs[0];
    const u = this.units();
    const changeAbs = Math.abs(u === 'imperial' ? kgToLb(change) : change);
    return {
      min: formatWeight(Math.min(...kgs), u),
      max: formatWeight(Math.max(...kgs), u),
      avg: formatWeight(avg(kgs), u),
      change: rows.length > 1 ? `${change > 0 ? '+' : change < 0 ? '−' : '±'}${changeAbs.toFixed(1)} ${this.weightUnit()}` : null,
      count: rows.length,
    };
  });

  /** Insights for the newest reading: BMI, healthy range, waist measures. */
  protected weightInsight = computed(() => {
    const row = this.latestWeight();
    if (!row) return null;
    const age = this.ageAt(row.v.measured_at);
    const adult = age === null || age >= 240;
    let healthyRange: string | null = null;
    if (row.heightCm && adult) {
      const m2 = (row.heightCm / 100) ** 2;
      healthyRange = `${this.fmtWeight(18.5 * m2)} – ${this.fmtWeight(24.9 * m2)}`;
    }
    // Waist: newest reading that has one, else the profile's current waist (set but not
    // yet saved with a reading).
    const waistRow = [...this.weightRowsAll()].reverse().find((r) => r.v.waist_cm != null);
    const member = this.member();
    const waistSrc = waistRow
      ? { cm: waistRow.v.waist_cm!, heightCm: waistRow.heightCm, at: waistRow.v.measured_at as string | null }
      : member.waist_cm != null
        ? { cm: member.waist_cm, heightCm: member.height_cm, at: null }
        : null;
    let whtr: Result | null = null;
    let waist: Result | null = null;
    if (waistSrc) {
      const wAge = waistSrc.at ? this.ageAt(waistSrc.at) : ageInMonths(member.date_of_birth, new Date().toISOString().slice(0, 16));
      if (waistSrc.heightCm) whtr = classifyWaistToHeight(waistSrc.cm, waistSrc.heightCm, wAge);
      waist = classifyWaist(waistSrc.cm, this.sex(), wAge);
    }
    return { row, healthyRange, whtr, waist, waistSrc, adult };
  });

  protected weightSeries = computed<ChartSeries[]>(() => {
    const insights = this.weightInsights();
    return [
      {
        key: 'weight',
        label: 'Weight',
        color: SYS_COLOR,
        points: this.weightRows().map((r) => ({
          t: toMs(r.v.measured_at),
          v: this.displayWeight(r.v.weight_kg!),
          color: insights && r.bmi ? TONE_COLOR[r.bmi.tone] : undefined,
          note:
            insights && r.bmi
              ? `BMI ${r.bmi.bmi.toFixed(1)} · ${r.bmi.label}${r.bmi.percentile != null ? ` (${this.ordinal(r.bmi.percentile)} percentile)` : ''}`
              : undefined,
        })),
      },
    ];
  });

  /** Adult BMI categories as weight bands for the current height. */
  protected weightBands = computed<ChartBand[]>(() => {
    if (!this.weightInsights()) return [];
    const ins = this.weightInsight();
    if (!ins?.row.heightCm || !ins.adult) return [];
    return adultWeightBands(ins.row.heightCm).map(({ min, max, band }) => ({
      min: this.displayWeight(min),
      max: max === Infinity ? 1e6 : this.displayWeight(max),
      color: TONE_COLOR[band.tone],
      label: band.label,
    }));
  });

  protected ordinal(p: number): string {
    const n = Math.min(99, Math.max(1, Math.round(p)));
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
    return `${n}${s}`;
  }

  protected isClassified = isClassified;
  protected kgDisplay = (kg: number) => this.displayWeight(kg).toFixed(1);

  // ------------------------------------------------------------ actions

  protected add(kind: VitalKind): void {
    this.openDialog({ kind });
  }

  protected edit(v: Vital): void {
    this.openDialog({ kind: v.kind, vital: v });
  }

  private openDialog(opts: { kind: VitalKind; vital?: Vital }): void {
    const data: VitalDialogData = {
      ...opts,
      member: this.member(),
      units: this.units(),
      showInsights:
        opts.kind === 'bp' ? this.bpInsights() : opts.kind === 'hr' ? this.hrInsights() : this.weightInsights(),
      bpStandard: this.bpStandard(),
    };
    this.dialog
      .open(VitalDialog, { data, width: '520px' })
      .afterClosed()
      .subscribe((res) => res && this.reload());
  }

  protected editMeasurements(): void {
    const data: MeasurementsDialogData = { member: this.member(), units: this.units() };
    this.dialog
      .open(MeasurementsDialog, { data, width: '440px' })
      .afterClosed()
      .subscribe((m) => m && this.memberChange.emit(m));
  }

  protected remove(v: Vital): void {
    const what =
      v.kind === 'bp'
        ? `${v.systolic}/${v.diastolic} reading`
        : v.kind === 'hr'
          ? `${v.pulse} bpm reading`
          : `${this.fmtWeight(v.weight_kg!)} reading`;
    this.dialog
      .open(ConfirmDialog, {
        data: {
          title: `Delete the ${what}?`,
          message: `From ${fmtAt(v.measured_at)}. This can't be undone.`,
          confirmLabel: 'Delete',
          danger: true,
        },
      })
      .afterClosed()
      .subscribe((ok) => ok && this.api.deleteVital(v.id).subscribe(() => this.reload()));
  }
}
