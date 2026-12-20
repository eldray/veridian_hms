// src/components/vitals/VitalsEntryForm.tsx
// One vitals form for every place vitals are recorded: inline on the Vital Signs page, and inside the
// modal used for edits and by the nursing workspace. General vitals only; antenatal findings (FHR,
// fundal height, presentation...) are entered on the Antenatal page.
import React, { useMemo, useState } from 'react';
import { Activity, Droplets, Gauge, Heart, Ruler, Thermometer, Weight, Wind } from 'lucide-react';
import { Button, INPUT, cn } from '../ui';
import {
  VITAL_LIMITS, calcBmi, evaluateVitals, validateVitalValues, valuesFromRecord, vitalValuesToPayload,
  vitalValuesToRecord, type NumericVitalField, type VitalFormValues, type VitalKey, type VitalLevel,
} from '../../utils/vitalFlags';
import type { VitalsEntry } from '../../types';

interface VitalsEntryFormProps {
  /** Values to start from when editing an existing record. */
  initialData?: VitalsEntry;
  isEditing?: boolean;
  isLoading: boolean;
  /** The patient's latest record, shown as "Last ..." under each field for comparison. */
  previous?: any | null;
  onSubmit: (vitals: VitalsEntry) => void | Promise<void>;
  onCancel?: () => void;
  /** `modal` stacks the fields two across; `inline` uses the page width. */
  layout?: 'inline' | 'modal';
}

const LEVEL_TEXT: Record<VitalLevel, string> = {
  warning: 'text-[var(--icon-yellow-text)]',
  critical: 'text-[var(--icon-red-text)]',
};

const FIELDS: {
  key: NumericVitalField;
  label: string;
  icon: React.ElementType;
  color: string;
  placeholder: string;
  decimal: boolean;
  flag?: VitalKey;
}[] = [
  { key: 'temperature', label: 'Temperature', icon: Thermometer, color: 'text-[var(--icon-orange-text)]', placeholder: '36.6', decimal: true, flag: 'temp' },
  { key: 'pulse', label: 'Pulse', icon: Heart, color: 'text-[var(--icon-red-text)]', placeholder: '72', decimal: false, flag: 'pulse' },
  { key: 'respiration', label: 'Respiration', icon: Wind, color: 'text-[var(--icon-green-text)]', placeholder: '16', decimal: false },
  { key: 'spo2', label: 'SpO₂', icon: Droplets, color: 'text-[var(--icon-blue-text)]', placeholder: '98', decimal: true, flag: 'spo2' },
  { key: 'weight', label: 'Weight', icon: Weight, color: 'text-[var(--icon-yellow-text)]', placeholder: '65.5', decimal: true },
  { key: 'height', label: 'Height', icon: Ruler, color: 'text-[var(--icon-cyan-text)]', placeholder: '170', decimal: true },
  { key: 'muac', label: 'MUAC', icon: Ruler, color: 'text-[var(--icon-purple-text)]', placeholder: '25.0', decimal: true },
];

/** Keep digits (and one decimal point where allowed) so a stray letter or "e" never reaches the form. */
const clean = (raw: string, decimal: boolean) => {
  // Whole-number fields stop at a decimal point ("72.5" becomes "72", not "725").
  if (!decimal) return raw.split('.')[0].replace(/\D/g, '').slice(0, 4);
  const stripped = raw.replace(/[^\d.]/g, '');
  const [whole, ...rest] = stripped.split('.');
  return (rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole).slice(0, 7);
};

export const VitalsEntryForm: React.FC<VitalsEntryFormProps> = ({
  initialData,
  isEditing = false,
  isLoading,
  previous,
  onSubmit,
  onCancel,
  layout = 'inline',
}) => {
  const [values, setValues] = useState<VitalFormValues>(() => valuesFromRecord(initialData));

  const { errors, hasAny } = useMemo(() => validateVitalValues(values), [values]);
  const hasErrors = Object.keys(errors).length > 0;
  const { flags, alerts } = useMemo(() => evaluateVitals(vitalValuesToRecord(values)), [values]);
  const bmi = useMemo(() => calcBmi(
    errors.weight ? null : values.weight,
    errors.height ? null : values.height,
  ), [values.weight, values.height, errors.weight, errors.height]);
  const tagFor = (key?: VitalKey) => (key ? alerts.find((a) => a.key === key)?.tag : undefined);

  const prev = previous || null;
  const prevBp = prev?.bloodPressure || null;
  const prevOf = (key: NumericVitalField) => (prev && prev[key] !== null && prev[key] !== undefined ? prev[key] : null);

  const set = (field: keyof VitalFormValues, value: string) => setValues((cur) => ({ ...cur, [field]: value }));

  const canSave = hasAny && !hasErrors && !isLoading;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    void onSubmit(vitalValuesToPayload(values) as VitalsEntry);
  };

  const inputCls = (invalid: boolean) =>
    cn(INPUT, 'w-full pr-12', invalid && 'border-[var(--icon-red-text)] focus:ring-[var(--icon-red-text)]');

  const note = (error?: string, tag?: string, level?: VitalLevel, last?: string | null) => {
    if (error) return <p className="mt-1 text-[11px] font-medium text-[var(--icon-red-text)]" role="alert">{error}</p>;
    if (tag && level) {
      return (
        <p className={cn('mt-1 flex items-center gap-1 text-[11px] font-semibold', LEVEL_TEXT[level])}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" /> {tag}
        </p>
      );
    }
    if (last) return <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Last {last}</p>;
    return null;
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className={cn('grid gap-3', layout === 'inline' ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3' : 'grid-cols-2')}>
        {/* Blood pressure takes the full row: two numbers read as one reading */}
        <div className="col-span-2 sm:col-span-3 lg:col-span-2 xl:col-span-3">
          <label htmlFor="vitals-systolic" className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Gauge className="h-3.5 w-3.5 text-[var(--icon-cyan-text)]" /> Blood pressure
          </label>
          <div className="flex items-center gap-2">
            <input
              id="vitals-systolic"
              inputMode="numeric"
              autoComplete="off"
              placeholder="120"
              value={values.systolic}
              onChange={(e) => set('systolic', clean(e.target.value, false).slice(0, 3))}
              disabled={isLoading}
              aria-label="Systolic"
              aria-invalid={!!errors.systolic}
              className={cn(INPUT, 'w-24 text-center', errors.systolic && 'border-[var(--icon-red-text)]')}
            />
            <span className="text-[var(--text-tertiary)]">/</span>
            <input
              id="vitals-diastolic"
              inputMode="numeric"
              autoComplete="off"
              placeholder="80"
              value={values.diastolic}
              onChange={(e) => set('diastolic', clean(e.target.value, false).slice(0, 3))}
              disabled={isLoading}
              aria-label="Diastolic"
              aria-invalid={!!errors.diastolic}
              className={cn(INPUT, 'w-24 text-center', errors.diastolic && 'border-[var(--icon-red-text)]')}
            />
            <span className="text-xs text-[var(--text-tertiary)]">mmHg</span>
          </div>
          {note(errors.systolic || errors.diastolic, tagFor('bp'), flags.bp, prevBp)}
        </div>

        {FIELDS.map(({ key, label, icon: Icon, color, placeholder, decimal, flag }) => {
          const last = prevOf(key);
          return (
            <div key={key}>
              <label htmlFor={`vitals-${key}`} className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                <Icon className={cn('h-3.5 w-3.5', color)} /> {label}
              </label>
              <div className="relative">
                <input
                  id={`vitals-${key}`}
                  inputMode={decimal ? 'decimal' : 'numeric'}
                  autoComplete="off"
                  placeholder={placeholder}
                  value={values[key]}
                  onChange={(e) => set(key, clean(e.target.value, decimal))}
                  disabled={isLoading}
                  aria-invalid={!!errors[key]}
                  className={inputCls(!!errors[key])}
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--text-tertiary)]">
                  {VITAL_LIMITS[key].unit}
                </span>
              </div>
              {note(errors[key], tagFor(flag), flag ? flags[flag] : undefined, last !== null ? `${last} ${VITAL_LIMITS[key].unit}` : null)}
            </div>
          );
        })}

        {/* Calculated by the server on save; shown here so a wrong height or weight is noticed now */}
        <div>
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Activity className="h-3.5 w-3.5 text-[var(--icon-purple-text)]" /> BMI
          </span>
          <div className="flex h-[38px] items-center rounded-lg border border-dashed border-[var(--border-color)] bg-[var(--bg-main)] px-3 text-sm font-semibold text-[var(--text-primary)]">
            {bmi !== null ? bmi : <span className="text-xs font-normal text-[var(--text-tertiary)]">Weight and height</span>}
            {bmi !== null && <span className="ml-1 text-xs font-normal text-[var(--text-tertiary)]">kg/m²</span>}
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="vitals-notes" className="mb-1 block text-xs font-medium text-[var(--text-primary)]">Notes <span className="font-normal text-[var(--text-tertiary)]">(optional)</span></label>
        <textarea
          id="vitals-notes"
          rows={2}
          value={values.notes}
          onChange={(e) => set('notes', e.target.value)}
          placeholder="Position, arm used, patient crying, repeat reading…"
          disabled={isLoading}
          className={cn(INPUT, 'w-full resize-none')}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-color)] pt-3">
        <Button type="submit" variant="primary" icon={Heart} disabled={!canSave}>
          {isLoading ? 'Saving…' : isEditing ? 'Update vitals' : 'Save vitals'}
        </Button>
        <Button type="button" variant="secondary" disabled={isLoading || !hasAny} onClick={() => setValues(valuesFromRecord(isEditing ? initialData : null))}>
          {isEditing ? 'Reset' : 'Clear'}
        </Button>
        {onCancel && <Button type="button" variant="ghost" disabled={isLoading} onClick={onCancel}>Cancel</Button>}
        {!hasAny && <span className="text-[11px] text-[var(--text-tertiary)]">Enter at least one reading.</span>}
        {hasAny && hasErrors && <span className="text-[11px] text-[var(--icon-red-text)]">Fix the highlighted values to save.</span>}
      </div>
    </form>
  );
};
