import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';

export interface ChartPoint {
  /** Epoch ms. */
  t: number;
  v: number;
  /** Optional per-point marker color (e.g. category color). Falls back to the series color. */
  color?: string;
  /** Optional extra line shown in the tooltip for this point. */
  note?: string;
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  points: ChartPoint[];
}

export interface ChartBand {
  min: number;
  max: number;
  color: string;
  label: string;
}

export interface ChartRefLine {
  v: number;
  label: string;
}

const HEIGHT = 260;
const PAD = { top: 16, right: 16, bottom: 28, left: 44 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function niceStep(span: number, target: number): number {
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

function fmtDate(t: number, long: boolean): string {
  const d = new Date(t);
  return long
    ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
    : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/**
 * Small dependency-free SVG line chart for readings over time: one shared y-axis,
 * optional shaded category bands and dashed reference lines, crosshair tooltip.
 * Timestamps are treated as UTC wall-clock (see Vital.measured_at).
 */
@Component({
  selector: 'app-trend-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="chart-wrap">
      @if (series().length > 1) {
        <div class="legend" aria-hidden="true">
          @for (s of series(); track s.key) {
            <span class="legend-item"><span class="swatch" [style.background]="s.color"></span>{{ s.label }}</span>
          }
        </div>
      }
      <svg
        [attr.width]="width()"
        [attr.height]="height()"
        role="img"
        [attr.aria-label]="ariaLabel()"
        (pointermove)="onMove($event)"
        (pointerleave)="hover.set(null)"
      >
        @for (b of bandRects(); track b.label) {
          <rect [attr.x]="pad.left" [attr.y]="b.y" [attr.width]="plotW()" [attr.height]="b.h" [attr.fill]="b.color" fill-opacity="0.12" />
          @if (b.h > 14) {
            <text class="band-label" [attr.x]="width() - pad.right - 4" [attr.y]="b.y + 12" text-anchor="end">{{ b.label }}</text>
          }
        }
        @for (tk of yTicks(); track tk.v) {
          <line class="grid" [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="tk.y" [attr.y2]="tk.y" />
          <text class="axis" [attr.x]="pad.left - 6" [attr.y]="tk.y + 4" text-anchor="end">{{ tk.v }}</text>
        }
        @for (tk of xTicks(); track tk.t) {
          <text class="axis" [attr.x]="tk.x" [attr.y]="height() - 8" text-anchor="middle">{{ tk.label }}</text>
        }
        <line class="baseline" [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="height() - pad.bottom" [attr.y2]="height() - pad.bottom" />
        @for (r of refLineYs(); track r.label) {
          <line class="ref" [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="r.y" [attr.y2]="r.y" />
          <text class="ref-label" [attr.x]="pad.left + 4" [attr.y]="r.y - 4">{{ r.label }}</text>
        }
        @for (s of paths(); track s.key) {
          <path [attr.d]="s.d" fill="none" [attr.stroke]="s.color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          @for (p of s.dots; track $index) {
            <circle [attr.cx]="p.x" [attr.cy]="p.y" r="4.5" [attr.fill]="p.color" stroke="#fff" stroke-width="2" />
          }
        }
        @if (hoverInfo(); as h) {
          <line class="crosshair" [attr.x1]="h.x" [attr.x2]="h.x" [attr.y1]="pad.top" [attr.y2]="height() - pad.bottom" />
          @for (r of h.rows; track r.label) {
            <circle [attr.cx]="h.x" [attr.cy]="r.y" r="6" [attr.fill]="r.color" stroke="#fff" stroke-width="2" />
          }
        }
      </svg>
      @if (hoverInfo(); as h) {
        <div class="tooltip" [style.left.px]="h.tipX" [class.flip]="h.flip">
          <div class="tip-date">{{ h.date }}</div>
          @for (r of h.rows; track r.label) {
            <div class="tip-row">
              <span class="swatch" [style.background]="r.seriesColor"></span>
              <span class="tip-label">{{ r.label }}</span>
              <span class="tip-value">{{ r.value }}</span>
            </div>
          }
          @if (h.note) {
            <div class="tip-note">{{ h.note }}</div>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .chart-wrap {
        position: relative;
      }
      svg {
        display: block;
        touch-action: pan-y;
      }
      .legend {
        display: flex;
        gap: 16px;
        font-size: 0.8rem;
        color: var(--text-secondary);
        margin-bottom: 4px;
      }
      .legend-item {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .swatch {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        display: inline-block;
        flex: 0 0 auto;
      }
      .grid {
        stroke: var(--border-subtle);
        stroke-width: 1;
      }
      .baseline {
        stroke: #b8c7c2;
        stroke-width: 1;
      }
      .axis {
        fill: var(--text-muted);
        font-size: 11px;
      }
      .band-label {
        fill: var(--text-secondary);
        font-size: 10px;
      }
      .ref {
        stroke: var(--text-muted);
        stroke-dasharray: 4 4;
        stroke-width: 1;
      }
      .ref-label {
        fill: var(--text-secondary);
        font-size: 10px;
      }
      .crosshair {
        stroke: var(--text-muted);
        stroke-width: 1;
      }
      .tooltip {
        position: absolute;
        top: 24px;
        transform: translateX(12px);
        background: var(--bg-surface);
        border: 1px solid var(--border-subtle);
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(22, 35, 54, 0.12);
        padding: 8px 10px;
        font-size: 0.8rem;
        pointer-events: none;
        min-width: 140px;
        z-index: 2;
      }
      .tooltip.flip {
        transform: translateX(calc(-100% - 12px));
      }
      .tip-date {
        color: var(--text-secondary);
        margin-bottom: 4px;
      }
      .tip-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .tip-label {
        color: var(--text-secondary);
        flex: 1;
      }
      .tip-value {
        font-weight: 500;
        color: var(--text-primary);
        font-variant-numeric: tabular-nums;
      }
      .tip-note {
        margin-top: 4px;
        color: var(--text-primary);
      }
    `,
  ],
})
export class TrendChart {
  readonly series = input.required<ChartSeries[]>();
  readonly bands = input<ChartBand[]>([]);
  readonly refLines = input<ChartRefLine[]>([]);
  readonly unit = input('');
  readonly decimals = input(0);
  readonly ariaLabel = input('Trend chart');

  /** Chart height in px. Smaller on dashboard widgets. */
  readonly height = input(HEIGHT);
  protected readonly pad = PAD;
  protected readonly width = signal(600);
  protected readonly hover = signal<number | null>(null);

  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const el = this.host.nativeElement;
      const ro = new ResizeObserver(() => this.width.set(Math.max(280, el.clientWidth)));
      ro.observe(el);
      destroyRef.onDestroy(() => ro.disconnect());
    });
  }

  protected plotW = computed(() => this.width() - PAD.left - PAD.right);
  private plotH = computed(() => this.height() - PAD.top - PAD.bottom);

  private times = computed(() => {
    const set = new Set<number>();
    for (const s of this.series()) for (const p of s.points) set.add(p.t);
    return [...set].sort((a, b) => a - b);
  });

  private xDomain = computed<[number, number]>(() => {
    const t = this.times();
    if (t.length === 0) return [Date.now() - 864e5, Date.now()];
    const day = 864e5;
    if (t[0] === t[t.length - 1]) return [t[0] - day, t[0] + day];
    const pad = (t[t.length - 1] - t[0]) * 0.03;
    return [t[0] - pad, t[t.length - 1] + pad];
  });

  private yDomain = computed<[number, number, number]>(() => {
    const vals = this.series().flatMap((s) => s.points.map((p) => p.v));
    for (const r of this.refLines()) vals.push(r.v);
    if (vals.length === 0) return [0, 100, 20];
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const span = Math.max(hi - lo, 4);
    lo -= span * 0.15;
    hi += span * 0.15;
    const step = niceStep(hi - lo, 5);
    return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
  });

  private x = (t: number) => {
    const [a, b] = this.xDomain();
    return PAD.left + ((t - a) / (b - a)) * this.plotW();
  };
  private y = (v: number) => {
    const [lo, hi] = this.yDomain();
    return PAD.top + (1 - (v - lo) / (hi - lo)) * this.plotH();
  };

  protected yTicks = computed(() => {
    const [lo, hi, step] = this.yDomain();
    const out: { v: number; y: number }[] = [];
    for (let v = lo; v <= hi + step / 2; v += step) {
      const rounded = Math.round(v * 100) / 100;
      out.push({ v: rounded, y: this.y(rounded) });
    }
    return out;
  });

  protected xTicks = computed(() => {
    const [a, b] = this.xDomain();
    const n = Math.max(2, Math.min(6, Math.floor(this.plotW() / 110)));
    const long = b - a > 300 * 864e5;
    return Array.from({ length: n }, (_, i) => {
      const t = a + ((b - a) * (i + 0.5)) / n;
      return { t, x: this.x(t), label: fmtDate(t, long) };
    });
  });

  protected bandRects = computed(() => {
    const [lo, hi] = this.yDomain();
    return this.bands()
      .filter((b) => b.max > lo && b.min < hi)
      .map((b) => {
        const top = this.y(Math.min(b.max, hi));
        const bottom = this.y(Math.max(b.min, lo));
        return { y: top, h: bottom - top, color: b.color, label: b.label };
      });
  });

  protected refLineYs = computed(() => this.refLines().map((r) => ({ label: r.label, y: this.y(r.v) })));

  protected paths = computed(() => {
    this.width();
    return this.series().map((s) => {
      const pts = s.points.map((p) => ({ x: this.x(p.t), y: this.y(p.v), color: p.color ?? s.color }));
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      return { key: s.key, color: s.color, d, dots: pts };
    });
  });

  protected onMove(ev: PointerEvent): void {
    const times = this.times();
    if (!times.length) return;
    const svg = ev.currentTarget as SVGElement;
    const mx = ev.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    let bestD = Infinity;
    times.forEach((t, i) => {
      const d = Math.abs(this.x(t) - mx);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    this.hover.set(times[best]);
  }

  protected hoverInfo = computed(() => {
    const t = this.hover();
    if (t === null) return null;
    const x = this.x(t);
    const dec = this.decimals();
    const unit = this.unit();
    let note: string | undefined;
    const rows = this.series().flatMap((s) => {
      const p = s.points.find((pt) => pt.t === t);
      if (!p) return [];
      note ??= p.note;
      return [
        {
          label: s.label,
          value: `${p.v.toFixed(dec)}${unit ? ' ' + unit : ''}`,
          y: this.y(p.v),
          color: p.color ?? s.color,
          seriesColor: s.color,
        },
      ];
    });
    const d = new Date(t);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    const date = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} · ${hh}:${mm}`;
    return { x, tipX: x, flip: x > this.width() * 0.6, rows, note, date };
  });
}
