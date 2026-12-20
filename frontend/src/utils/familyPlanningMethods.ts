// Family-planning method catalogue and the small, pure helpers the entry page builds on.
// Kept free of React so the guidance rules can be unit-tested.
import type { ElementType } from 'react';
import {
  Activity, AlertCircle, Baby, Calendar, Heart, Info, Pill, Shield, ShieldCheck, Syringe, Target,
} from 'lucide-react';

export interface FpMethodOption {
  value: string;
  label: string;
  icon?: ElementType;
}

export const FP_METHODS: Record<string, FpMethodOption[]> = {
  modern_short_acting: [
    { value: 'pill_coc', label: 'Combined Oral Pills (COC)', icon: Pill },
    { value: 'pill_pop', label: 'Progestin-Only Pills (POP)', icon: Pill },
    { value: 'injectable_dmpa', label: 'Injectable (DMPA)', icon: Syringe },
    { value: 'injectable_net_en', label: 'Injectable (NET-EN)', icon: Syringe },
    { value: 'condom_male', label: 'Male Condom', icon: Shield },
    { value: 'condom_female', label: 'Female Condom', icon: Shield },
  ],
  modern_long_acting: [
    { value: 'implant_implanon', label: 'Implant (Implanon)', icon: Activity },
    { value: 'implant_jadelle', label: 'Implant (Jadelle)', icon: Activity },
    { value: 'iud_copper', label: 'IUD (Copper)', icon: Target },
    { value: 'iud_hormonal', label: 'IUD (Hormonal)', icon: Target },
  ],
  permanent: [
    { value: 'female_sterilization', label: 'Female Sterilization', icon: ShieldCheck },
    { value: 'male_sterilization', label: 'Male Sterilization', icon: ShieldCheck },
  ],
  traditional: [
    { value: 'lam', label: 'Lactational Amenorrhea (LAM)', icon: Baby },
    { value: 'withdrawal', label: 'Withdrawal', icon: Heart },
    { value: 'calendar', label: 'Calendar / Rhythm', icon: Calendar },
    { value: 'other_traditional', label: 'Other Traditional', icon: Info },
  ],
  emergency: [
    { value: 'emergency_contraception', label: 'Emergency Contraception', icon: AlertCircle },
  ],
};

export const CATEGORY_ORDER = ['modern_short_acting', 'modern_long_acting', 'permanent', 'traditional', 'emergency'] as const;

export const CATEGORY_LABELS: Record<string, string> = {
  modern_short_acting: 'Short-Acting',
  modern_long_acting: 'Long-Acting',
  permanent: 'Permanent',
  traditional: 'Traditional',
  emergency: 'Emergency',
};

export const METHOD_LABELS: Record<string, string> = {};
export const METHOD_CATEGORY_OF: Record<string, string> = {};
Object.entries(FP_METHODS).forEach(([category, methods]) => {
  methods.forEach((m) => {
    METHOD_LABELS[m.value] = m.label;
    METHOD_CATEGORY_OF[m.value] = category;
  });
});

export interface DateOffset { months?: number; weeks?: number; days?: number }

export interface MethodGuide {
  /** One line on how the method is used / how long it lasts. */
  schedule: string;
  /** Typical first return visit. A starting point the clinician can change, not a rule. */
  followUp?: DateOffset & { note: string };
}

export const METHOD_GUIDE: Record<string, MethodGuide> = {
  pill_coc: { schedule: 'One pill daily', followUp: { months: 3, note: 'Resupply, usually in 3 months' } },
  pill_pop: { schedule: 'One pill daily, same time', followUp: { months: 3, note: 'Resupply, usually in 3 months' } },
  injectable_dmpa: { schedule: 'Every 3 months (13 weeks)', followUp: { weeks: 13, note: 'Next injection, 13 weeks' } },
  injectable_net_en: { schedule: 'Every 2 months (8 weeks)', followUp: { weeks: 8, note: 'Next injection, 8 weeks' } },
  condom_male: { schedule: 'Every time; resupply as needed', followUp: { months: 1, note: 'Resupply in a month' } },
  condom_female: { schedule: 'Every time; resupply as needed', followUp: { months: 1, note: 'Resupply in a month' } },
  implant_implanon: { schedule: 'Lasts up to 3 years', followUp: { weeks: 6, note: 'Insertion check, about 6 weeks' } },
  implant_jadelle: { schedule: 'Lasts up to 5 years', followUp: { weeks: 6, note: 'Insertion check, about 6 weeks' } },
  iud_copper: { schedule: 'Lasts up to 10 years', followUp: { weeks: 6, note: 'Post-insertion check, about 6 weeks' } },
  iud_hormonal: { schedule: 'Lasts up to 5 years', followUp: { weeks: 6, note: 'Post-insertion check, about 6 weeks' } },
  female_sterilization: { schedule: 'Permanent', followUp: { days: 7, note: 'Wound check, about 1 week' } },
  male_sterilization: { schedule: 'Permanent', followUp: { months: 3, note: 'Semen check, about 3 months' } },
  lam: { schedule: 'Up to 6 months after delivery', followUp: { months: 1, note: 'Review in a month' } },
  withdrawal: { schedule: 'Each time' },
  calendar: { schedule: 'Each cycle' },
  other_traditional: { schedule: 'As practised' },
  emergency_contraception: { schedule: 'As soon as possible after unprotected sex' },
};

export const MEC_OPTIONS = [
  { value: '1', label: 'Category 1 — no restriction' },
  { value: '2', label: 'Category 2 — benefits generally outweigh risks' },
  { value: '3', label: 'Category 3 — risks usually outweigh benefits' },
  { value: '4', label: 'Category 4 — unacceptable health risk' },
];

export const COMMON_SIDE_EFFECTS = [
  'Spotting', 'Irregular bleeding', 'Amenorrhoea', 'Heavy periods', 'Headache', 'Nausea',
  'Dizziness', 'Weight change', 'Mood changes', 'Breast tenderness',
];

export const FOLLOW_UP_CHIPS: { label: string; offset: DateOffset }[] = [
  { label: '1 month', offset: { months: 1 } },
  { label: '3 months', offset: { months: 3 } },
  { label: '6 months', offset: { months: 6 } },
  { label: '1 year', offset: { months: 12 } },
];

// ── Dates ────────────────────────────────────────────────────────────────

/** `YYYY-MM-DD` for an `<input type="date">`, in local time. */
export function toDateInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addToDate(base: Date, offset: DateOffset): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (offset.months) next.setMonth(next.getMonth() + offset.months);
  if (offset.weeks) next.setDate(next.getDate() + offset.weeks * 7);
  if (offset.days) next.setDate(next.getDate() + offset.days);
  return next;
}

export function startOfDay(value: Date | string): Date {
  const d = new Date(value);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function daysBetween(from: Date | string, to: Date | string): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000);
}

/** Where a booked follow-up stands relative to today. */
export function followUpStatus(nextFollowUp: string | Date | null | undefined, today: Date = new Date()) {
  if (!nextFollowUp) return null;
  const days = daysBetween(today, nextFollowUp);
  if (days < 0) return { tone: 'red' as const, label: `Overdue by ${-days} day${days === -1 ? '' : 's'}`, days };
  if (days === 0) return { tone: 'orange' as const, label: 'Due today', days };
  if (days <= 7) return { tone: 'orange' as const, label: `Due in ${days} day${days === 1 ? '' : 's'}`, days };
  return { tone: 'green' as const, label: 'Upcoming', days };
}

// ── Guidance ─────────────────────────────────────────────────────────────

export function parseBloodPressure(value: unknown): { systolic: number; diastolic: number } | null {
  const match = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(String(value ?? ''));
  if (!match) return null;
  return { systolic: Number(match[1]), diastolic: Number(match[2]) };
}

export type HintTone = 'info' | 'warning' | 'danger';
export interface Hint { tone: HintTone; text: string }

export interface GuidanceInput {
  method: string;
  serviceDate: string; // YYYY-MM-DD
  isPostpartum: boolean;
  postpartumWeeks: string;
  bloodPressure?: string | null;
  /** The client's most recent earlier service, when there is one. */
  lastService?: { method: string; serviceDate: string | Date } | null;
  /** The client's booked follow-up from their latest service. */
  nextFollowUp?: string | Date | null;
  today?: Date;
}

// How early / late a repeat injection can be given. DMPA is due every 13 weeks and may be given up to
// 4 weeks early; NET-EN every 8 weeks and up to 2 weeks early. Past 4 (DMPA) or 2 (NET-EN) weeks late,
// pregnancy should be reasonably excluded first.
const INJECTABLE_WINDOWS: Record<string, { intervalWeeks: number; earlyWeeks: number; lateWeeks: number; name: string }> = {
  injectable_dmpa: { intervalWeeks: 13, earlyWeeks: 4, lateWeeks: 4, name: 'DMPA' },
  injectable_net_en: { intervalWeeks: 8, earlyWeeks: 2, lateWeeks: 2, name: 'NET-EN' },
};

/**
 * Advisory prompts for the clinician. They never block saving; the clinician decides. Numbers follow
 * the usual WHO medical-eligibility and re-injection guidance and should be read against the local protocol.
 */
export function buildGuidance(input: GuidanceInput): Hint[] {
  const hints: Hint[] = [];
  const today = input.today ?? new Date();
  const { method } = input;
  const bp = parseBloodPressure(input.bloodPressure);

  if (method === 'pill_coc' && bp && (bp.systolic >= 140 || bp.diastolic >= 90)) {
    hints.push({
      tone: 'danger',
      text: `Blood pressure is ${bp.systolic}/${bp.diastolic}. Combined pills are generally not recommended at 140/90 or above; consider a progestin-only or non-hormonal method.`,
    });
  }

  if (method === 'pill_coc' && input.isPostpartum) {
    const weeks = input.postpartumWeeks === '' ? null : Number(input.postpartumWeeks);
    if (weeks === null || (Number.isFinite(weeks) && weeks < 26)) {
      hints.push({
        tone: 'warning',
        text: 'If she is breastfeeding, combined pills are generally avoided in the first 6 months after delivery. Progestin-only methods or an IUD are usually preferred.',
      });
    }
  }

  const window = INJECTABLE_WINDOWS[method];
  const last = input.lastService;
  if (window && last && last.method === method) {
    const sinceDays = daysBetween(last.serviceDate, input.serviceDate || today);
    const weeksSince = Math.floor(sinceDays / 7);
    if (sinceDays >= 0 && weeksSince < window.intervalWeeks - window.earlyWeeks) {
      hints.push({
        tone: 'warning',
        text: `The last ${window.name} injection was ${weeksSince} week${weeksSince === 1 ? '' : 's'} ago. It is usually repeated every ${window.intervalWeeks} weeks and can be given up to ${window.earlyWeeks} weeks early, so check whether she is due.`,
      });
    } else if (sinceDays > (window.intervalWeeks + window.lateWeeks) * 7) {
      hints.push({
        tone: 'warning',
        text: `More than ${window.lateWeeks} weeks late for ${window.name}. Confirm she is not pregnant before giving the injection.`,
      });
    }
  }

  if (last && method && last.method !== method) {
    hints.push({
      tone: 'info',
      text: `Switching from ${METHOD_LABELS[last.method] ?? last.method}. Record the reason in the notes and advise when the previous method should stop.`,
    });
  }

  if (METHOD_CATEGORY_OF[method] === 'permanent') {
    hints.push({
      tone: 'warning',
      text: 'Permanent method: confirm the client understands it is meant to be irreversible, and document consent before saving.',
    });
  }

  if (method === 'emergency_contraception') {
    hints.push({ tone: 'info', text: 'Offer counselling on an ongoing method after emergency contraception.' });
  }

  const status = followUpStatus(input.nextFollowUp, today);
  if (status && status.days < 0) {
    hints.push({
      tone: 'info',
      text: `The follow-up booked at the last visit was missed (${status.label.toLowerCase()}). Ask about any missed doses or unprotected sex.`,
    });
  }

  return hints;
}

export interface ValidationInput {
  method: string;
  serviceDate: string;
  informedConsent: boolean;
  isEditing: boolean;
  hasVisit: boolean;
  isPostpartum: boolean;
  postpartumWeeks: string;
  nextFollowUpDate: string;
  today?: Date;
}

/** The server's own rules, surfaced before saving instead of after. Empty when the record can be saved. */
export function validateServiceForm(input: ValidationInput): string[] {
  const problems: string[] = [];
  const today = toDateInput(input.today ?? new Date());
  if (!input.method) problems.push('Choose a method');
  if (!input.serviceDate) problems.push('Enter the service date');
  else if (input.serviceDate > today) problems.push('The service date cannot be in the future');
  // The server insists on documented consent for a new record; older records can still be edited.
  if (!input.isEditing && !input.informedConsent) problems.push('Document informed consent');
  if (input.postpartumWeeks !== '') {
    const weeks = Number(input.postpartumWeeks);
    if (!input.isPostpartum || !Number.isInteger(weeks) || weeks < 0 || weeks > 52) {
      problems.push('Postpartum weeks must be a whole number from 0 to 52');
    }
  }
  if (input.nextFollowUpDate && input.serviceDate && input.nextFollowUpDate < input.serviceDate) {
    problems.push('The follow-up cannot be before the service date');
  }
  if (!input.isEditing && !input.hasVisit) problems.push('Open this page from the Family Planning queue');
  return problems;
}
