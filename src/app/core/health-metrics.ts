/**
 * Blood pressure and body-size classification. Pure functions, no Angular.
 *
 * Sources (chosen to match current US clinical practice):
 * - Adult blood pressure: 2025 AHA/ACC High Blood Pressure Guideline, which kept the
 *   2017 categories (normal <120/<80, elevated 120-129/<80, stage 1 130-139 or 80-89,
 *   stage 2 >=140 or >=90) and calls >180 and/or >120 "severe hypertension".
 * - Optional European scale: 2024 ESC Guidelines for elevated blood pressure and
 *   hypertension (non-elevated <120/<70, elevated 120-139 or 70-89, hypertension
 *   >=140 or >=90). Adults only.
 * - Ages 13-17: 2017 AAP Clinical Practice Guideline, which uses the same cut-offs as
 *   adults. Under 13 needs percentile tables by age, sex and height, so we don't classify.
 * - Adult BMI (20+): WHO / CDC categories, with obesity split into classes 1-3.
 * - Children 2-19: CDC 2000 BMI-for-age percentiles (LMS method), with the CDC 2022
 *   severe-obesity classes at 120% and 140% of the 95th percentile.
 * - Waist-to-height ratio: NICE (2022 update, carried into NG246 in 2025): 0.5-0.59
 *   increased risk, 0.6+ high risk. The 2025 Lancet Commission on clinical obesity also recommends
 *   confirming BMI with a waist measure, because BMI alone misclassifies muscular and
 *   older people.
 * - Waist circumference by sex: WHO / NIH (men >94 cm increased, >102 cm high;
 *   women >80 cm increased, >88 cm high).
 */
import { BMI_LMS_FEMALE, BMI_LMS_MALE, LmsRow } from './cdc-bmi-lms';

export type Tone = 'info' | 'good' | 'warning' | 'serious' | 'critical' | 'severe';

export interface Classification {
  /** Short category name, e.g. "Stage 1 hypertension". */
  label: string;
  tone: Tone;
  /** One-line explanation of the range, e.g. "130–139 or 80–89 mmHg". */
  range: string;
  /** Which guideline the result comes from. */
  source: string;
}

/** A category that could not be computed, with the reason. */
export interface Unclassified {
  label: null;
  reason: string;
}

export type Result = Classification | Unclassified;

export function isClassified(r: Result | null | undefined): r is Classification {
  return !!r && r.label !== null;
}

/** Hex color per tone. Status palette; always shown next to a text label. */
export const TONE_COLOR: Record<Tone, string> = {
  info: '#2a78d6',
  good: '#0ca30c',
  warning: '#fab219',
  serious: '#ec835a',
  critical: '#d03b3b',
  severe: '#8f1d1d',
};

// ---------------------------------------------------------------- units

export type UnitSystem = 'imperial' | 'metric';

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;

export const kgToLb = (kg: number) => kg / KG_PER_LB;
export const lbToKg = (lb: number) => lb * KG_PER_LB;
export const cmToIn = (cm: number) => cm / CM_PER_IN;
export const inToCm = (inch: number) => inch * CM_PER_IN;

export function formatWeight(kg: number, units: UnitSystem): string {
  return units === 'imperial' ? `${kgToLb(kg).toFixed(1)} lb` : `${kg.toFixed(1)} kg`;
}

export function formatHeight(cm: number, units: UnitSystem): string {
  if (units === 'metric') return `${Math.round(cm)} cm`;
  const totalIn = Math.round(cmToIn(cm));
  return `${Math.floor(totalIn / 12)}′ ${totalIn % 12}″`;
}

export function formatLength(cm: number, units: UnitSystem): string {
  return units === 'imperial' ? `${cmToIn(cm).toFixed(1)} in` : `${cm.toFixed(1)} cm`;
}

// ---------------------------------------------------------------- age & sex

export type BiologicalSex = 'male' | 'female';

/** Maps the free-text member sex to the value growth charts need, or null. */
export function biologicalSex(sex: string | null | undefined): BiologicalSex | null {
  const s = (sex ?? '').trim().toLowerCase();
  if (s === 'male' || s === 'm') return 'male';
  if (s === 'female' || s === 'f') return 'female';
  return null;
}

/** Age in months at `at` (YYYY-MM-DD…), or null without a date of birth. */
export function ageInMonths(dob: string | null | undefined, at: string): number | null {
  if (!dob) return null;
  const [by, bm, bd] = dob.slice(0, 10).split('-').map(Number);
  const [ay, am, ad] = at.slice(0, 10).split('-').map(Number);
  if (!by || !ay) return null;
  const days = (Date.UTC(ay, am - 1, ad || 1) - Date.UTC(by, bm - 1, bd || 1)) / 86_400_000;
  return days / 30.4375;
}

// ---------------------------------------------------------------- blood pressure

/** Which guideline to classify adult blood pressure against. */
export type BpStandard = 'aha' | 'esc';

export const BP_STANDARD_SOURCE: Record<BpStandard, string> = {
  aha: '2025 AHA/ACC guideline (US)',
  esc: '2024 ESC guideline (Europe)',
};
const BP_SOURCE_TEEN = '2017 AAP guideline (ages 13–17)';

export interface BpLevel {
  key: string;
  label: string;
  tone: Tone;
  range: string;
}

// "Low" isn't a category in either guideline; 90/60 is the commonly cited
// hypotension reference point, so both scales show it.
const LOW: BpLevel = { key: 'low', label: 'Low', tone: 'info', range: 'Below 90 or below 60 mmHg' };

/** Ordered lowest to highest. The legend and the colored scale render from these. */
export const BP_LEVELS: Record<BpStandard, readonly BpLevel[]> = {
  aha: [
    LOW,
    { key: 'normal', label: 'Normal', tone: 'good', range: 'Below 120 and below 80 mmHg' },
    { key: 'elevated', label: 'Elevated', tone: 'warning', range: '120–129 and below 80 mmHg' },
    { key: 'stage1', label: 'Stage 1 hypertension', tone: 'serious', range: '130–139 or 80–89 mmHg' },
    { key: 'stage2', label: 'Stage 2 hypertension', tone: 'critical', range: '140+ or 90+ mmHg' },
    {
      key: 'severe',
      label: 'Severe hypertension',
      tone: 'severe',
      range: 'Above 180 and/or above 120 mmHg. Recheck; seek care now if you have symptoms.',
    },
  ],
  // ESC 2024 replaced the old grades with three categories. Its "elevated" band is
  // wide (120-139 / 70-89) and treatment depends on cardiovascular risk within it.
  esc: [
    LOW,
    { key: 'nonelevated', label: 'Non-elevated', tone: 'good', range: 'Below 120 and below 70 mmHg' },
    { key: 'elevated', label: 'Elevated', tone: 'warning', range: '120–139 or 70–89 mmHg' },
    { key: 'hypertension', label: 'Hypertension', tone: 'critical', range: '140+ or 90+ mmHg' },
    {
      key: 'severe',
      label: 'Severe hypertension',
      tone: 'severe',
      range: '180+ or 110+ mmHg. Recheck; seek care now if you have symptoms.',
    },
  ],
};

export function bpLevel(systolic: number, diastolic: number, standard: BpStandard = 'aha'): BpLevel {
  const k = (key: string) => BP_LEVELS[standard].find((l) => l.key === key)!;
  // Higher category wins when systolic and diastolic disagree.
  if (standard === 'esc') {
    if (systolic >= 180 || diastolic >= 110) return k('severe');
    if (systolic >= 140 || diastolic >= 90) return k('hypertension');
    if (systolic >= 120 || diastolic >= 70) return k('elevated');
    if (systolic < 90 || diastolic < 60) return k('low');
    return k('nonelevated');
  }
  if (systolic > 180 || diastolic > 120) return k('severe');
  if (systolic >= 140 || diastolic >= 90) return k('stage2');
  if (systolic >= 130 || diastolic >= 80) return k('stage1');
  if (systolic >= 120) return k('elevated');
  if (systolic < 90 || diastolic < 60) return k('low');
  return k('normal');
}

/** Whether a reading at this age is classified against the chosen adult standard. */
export function usesAdultBpStandard(ageMonths: number | null): boolean {
  return ageMonths === null || ageMonths >= 18 * 12;
}

/**
 * Classify one reading (or an average) for someone of a given age.
 * `ageMonths` null means unknown DOB; we assume adult rather than refuse.
 * Ages 13-17 always use AAP 2017 (the ESC guideline covers adults only).
 */
export function classifyBp(
  systolic: number,
  diastolic: number,
  ageMonths: number | null,
  standard: BpStandard = 'aha',
): Result {
  if (ageMonths !== null && ageMonths < 13 * 12) {
    return {
      label: null,
      reason:
        'Under 13, blood pressure is judged against percentile tables for age, sex and height (AAP 2017). Ask your pediatrician.',
    };
  }
  const adult = usesAdultBpStandard(ageMonths);
  const level = bpLevel(systolic, diastolic, adult ? standard : 'aha');
  return {
    label: level.label,
    tone: level.tone,
    range: level.range,
    source: adult ? BP_STANDARD_SOURCE[standard] : BP_SOURCE_TEEN,
  };
}

// ---------------------------------------------------------------- BMI

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return weightKg / (m * m);
}

export interface BmiBand {
  min: number;
  max: number;
  label: string;
  tone: Tone;
}

/** Adult (20+) BMI categories, WHO / CDC. */
export const ADULT_BMI_BANDS: readonly BmiBand[] = [
  { min: 0, max: 18.5, label: 'Underweight', tone: 'warning' },
  { min: 18.5, max: 25, label: 'Healthy weight', tone: 'good' },
  { min: 25, max: 30, label: 'Overweight', tone: 'warning' },
  { min: 30, max: 35, label: 'Obesity class 1', tone: 'serious' },
  { min: 35, max: 40, label: 'Obesity class 2', tone: 'critical' },
  { min: 40, max: Infinity, label: 'Obesity class 3', tone: 'severe' },
];

function bandRange(b: BmiBand): string {
  if (b.min === 0) return `BMI below ${b.max}`;
  if (b.max === Infinity) return `BMI ${b.min} or higher`;
  return `BMI ${b.min}–${(b.max - 0.1).toFixed(1)}`;
}

/** Linear interpolation of the CDC LMS row for an age in months. */
function lmsAt(table: readonly LmsRow[], ageMonths: number): [number, number, number] {
  if (ageMonths <= table[0][0]) return [table[0][1], table[0][2], table[0][3]];
  for (let i = 1; i < table.length; i++) {
    const hi = table[i];
    if (ageMonths <= hi[0]) {
      const lo = table[i - 1];
      const t = (ageMonths - lo[0]) / (hi[0] - lo[0]);
      return [lo[1] + t * (hi[1] - lo[1]), lo[2] + t * (hi[2] - lo[2]), lo[3] + t * (hi[3] - lo[3])];
    }
  }
  const last = table[table.length - 1];
  return [last[1], last[2], last[3]];
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, error < 1.5e-7). */
function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** BMI at a given z-score for the LMS parameters. */
function bmiAtZ([L, M, S]: [number, number, number], z: number): number {
  return M * Math.pow(1 + L * S * z, 1 / L);
}

export interface BmiResult extends Classification {
  bmi: number;
  /** Children only: BMI-for-age percentile, 0–100. */
  percentile?: number;
}

/**
 * Classify a BMI for someone of the given age and sex. Adults (20+) use fixed cut-offs;
 * 2–19 year-olds use CDC percentiles, which need sex. Under 2 isn't classified by BMI.
 */
export function classifyBmi(
  value: number,
  ageMonths: number | null,
  sex: BiologicalSex | null,
): BmiResult | Unclassified {
  if (ageMonths === null || ageMonths >= 240) {
    const band = ADULT_BMI_BANDS.find((b) => value >= b.min && value < b.max)!;
    return {
      bmi: value,
      label: band.label,
      tone: band.tone,
      range: bandRange(band),
      source: 'WHO / CDC adult BMI',
    };
  }
  if (ageMonths < 24) {
    return {
      label: null,
      reason: 'Under 2, growth is tracked with WHO weight-for-length charts, not BMI.',
    };
  }
  if (!sex) {
    return {
      label: null,
      reason: 'Children’s BMI is compared to growth charts for their sex. Set Male or Female on the profile to see it.',
    };
  }
  const lms = lmsAt(sex === 'male' ? BMI_LMS_MALE : BMI_LMS_FEMALE, ageMonths);
  const [L, M, S] = lms;
  const z = (Math.pow(value / M, L) - 1) / (L * S);
  const percentile = normCdf(z) * 100;
  const p95 = bmiAtZ(lms, 1.6448536);
  const source = 'CDC BMI-for-age (ages 2–19)';
  const base = { bmi: value, percentile, source };
  if (value >= p95 * 1.4)
    return { ...base, label: 'Severe obesity (class 3)', tone: 'severe', range: '140% of the 95th percentile or more' };
  if (value >= p95 * 1.2)
    return { ...base, label: 'Severe obesity (class 2)', tone: 'critical', range: '120% of the 95th percentile or more' };
  if (percentile >= 95)
    return { ...base, label: 'Obesity', tone: 'serious', range: '95th percentile or above' };
  if (percentile >= 85)
    return { ...base, label: 'Overweight', tone: 'warning', range: '85th to below the 95th percentile' };
  if (percentile >= 5)
    return { ...base, label: 'Healthy weight', tone: 'good', range: '5th to below the 85th percentile' };
  return { ...base, label: 'Underweight', tone: 'warning', range: 'Below the 5th percentile' };
}

/**
 * Adult BMI band boundaries converted to weight (kg) for a height, so the weight chart
 * can shade the categories. Children's bands move with age, so this is adults only.
 */
export function adultWeightBands(heightCm: number): { min: number; max: number; band: BmiBand }[] {
  const m2 = (heightCm / 100) ** 2;
  return ADULT_BMI_BANDS.map((band) => ({ min: band.min * m2, max: band.max * m2, band }));
}

// ---------------------------------------------------------------- waist

/** Waist-to-height ratio, NICE. Adults; NICE also uses 0.5 as the cut-off from age 5. */
export function classifyWaistToHeight(waistCm: number, heightCm: number, ageMonths: number | null): Result {
  if (ageMonths !== null && ageMonths < 60) {
    return { label: null, reason: 'Waist-to-height ratio is used from age 5.' };
  }
  const ratio = waistCm / heightCm;
  const r = ratio.toFixed(2);
  const source = 'NICE waist-to-height ratio';
  if (ratio >= 0.6) return { label: `High risk (${r})`, tone: 'critical', range: '0.6 or more', source };
  if (ratio >= 0.5) return { label: `Increased risk (${r})`, tone: 'warning', range: '0.5–0.59', source };
  return { label: `Healthy (${r})`, tone: 'good', range: 'Below 0.5: keep your waist under half your height', source };
}

/** Sex-specific adult waist thresholds, WHO / NIH. */
export function classifyWaist(waistCm: number, sex: BiologicalSex | null, ageMonths: number | null): Result {
  if (ageMonths !== null && ageMonths < 18 * 12) {
    return { label: null, reason: 'Waist circumference thresholds are for adults.' };
  }
  if (!sex) return { label: null, reason: 'Waist thresholds differ by sex. Set Male or Female on the profile.' };
  const [inc, high] = sex === 'male' ? [94, 102] : [80, 88];
  const source = 'WHO / NIH waist circumference';
  if (waistCm > high)
    return { label: 'High risk', tone: 'critical', range: `Above ${high} cm (${Math.round(cmToIn(high))} in)`, source };
  if (waistCm > inc)
    return { label: 'Increased risk', tone: 'warning', range: `Above ${inc} cm (${Math.round(cmToIn(inc))} in)`, source };
  return { label: 'Low risk', tone: 'good', range: `${inc} cm (${Math.round(cmToIn(inc))} in) or less`, source };
}

// ---------------------------------------------------------------- heart rate

/**
 * Resting heart-rate ranges by age, awake. Adults: AHA (60–100 bpm). Children:
 * AHA Pediatric Advanced Life Support (PALS, 2020) normal awake ranges.
 */
const HR_RANGES: readonly { maxMonths: number; group: string; min: number; max: number }[] = [
  { maxMonths: 1, group: 'newborns', min: 100, max: 205 },
  { maxMonths: 12, group: 'infants', min: 100, max: 180 },
  { maxMonths: 36, group: 'toddlers (1–2)', min: 98, max: 140 },
  { maxMonths: 72, group: 'ages 3–5', min: 80, max: 120 },
  { maxMonths: 144, group: 'ages 6–11', min: 75, max: 118 },
  { maxMonths: Infinity, group: 'ages 12+', min: 60, max: 100 },
];

/** The normal resting range for an age (unknown age = adult). */
export function heartRateRange(ageMonths: number | null): { min: number; max: number; group: string } {
  const age = ageMonths ?? Infinity;
  return HR_RANGES.find((r) => age < r.maxMonths) ?? HR_RANGES[HR_RANGES.length - 1];
}

export function classifyHeartRate(bpm: number, ageMonths: number | null): Classification {
  const { min, max, group } = heartRateRange(ageMonths);
  const adult = ageMonths === null || ageMonths >= 18 * 12;
  const source = adult ? 'AHA resting heart rate' : 'AHA PALS 2020 ranges';
  const range = `Normal for ${adult ? 'adults' : group}: ${min}–${max} bpm`;
  if (bpm > max) return { label: 'Above normal (tachycardia)', tone: 'critical', range, source };
  if (bpm < min) return { label: 'Below normal (bradycardia)', tone: 'info', range, source };
  return { label: 'Normal resting', tone: 'good', range, source };
}
