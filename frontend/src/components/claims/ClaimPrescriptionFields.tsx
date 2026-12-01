import React, { useEffect, useMemo, useState } from 'react';
import { formatPrescriptionDisplay } from '../../utils/prescriptionDisplay';

export interface PrescriptionDetails {
  dosage: string;
  frequency: string;
  duration: string;
  route: string;
  instructions: string;
  quantityUnit: string;
}

const FREQUENCIES = [
  ['once', 'Once daily'], ['bd', 'Twice daily (BD)'], ['tds', 'Three times daily (TDS)'],
  ['qid', 'Four times daily (QID)'], ['stat', 'STAT (immediately)'], ['prn', 'As needed (PRN)'],
  ['nocte', 'At night (nocte)'], ['mane', 'In morning (mane)'],
  ['6hrly', 'Every 6 hours'], ['8hrly', 'Every 8 hours'], ['12hrly', 'Every 12 hours'], ['24hrly', 'Every 24 hours'], ['other', 'Other'],
];

const ROUTES = [
  ['oral', 'Oral'], ['iv', 'Intravenous (IV)'], ['im', 'Intramuscular (IM)'],
  ['sc', 'Subcutaneous'], ['topical', 'Topical'], ['inhalation', 'Inhalation'],
  ['rectal', 'Rectal'], ['sublingual', 'Sublingual'], ['nasal', 'Nasal'],
  ['ophthalmic', 'Eye'], ['otic', 'Ear'], ['vaginal', 'Vaginal'],
];

export const EMPTY_PRESCRIPTION: PrescriptionDetails = {
  dosage: '', frequency: '', duration: '', route: 'oral', instructions: '', quantityUnit: '',
};

export function formatPrescriptionDetails(value: PrescriptionDetails): string {
  return [
    formatPrescriptionDisplay(value.dosage, value.frequency, value.duration),
    value.instructions && `Instructions: ${value.instructions}`,
    value.quantityUnit && `Quantity unit: ${value.quantityUnit}`,
  ].filter(Boolean).join(' X ');
}

export function parsePrescriptionDetails(text?: string | null): PrescriptionDetails {
  const result = { ...EMPTY_PRESCRIPTION };
  if (!text) return result;
  const parts = text.split(/\s*(?:·| X )\s*/i);
  const hasCoreLabels = parts.some((part) => /^(Dose|Frequency|Duration|Route):\s*/i.test(part));
  if (!hasCoreLabels) {
    result.dosage = parts[0] ?? '';
    result.frequency = parts[1] ?? '';
    result.duration = parts[2] ?? '';
    for (const part of parts.slice(3)) {
      if (/^Instructions:\s*/i.test(part)) result.instructions = part.replace(/^Instructions:\s*/i, '');
      else if (/^Quantity unit:\s*/i.test(part)) result.quantityUnit = part.replace(/^Quantity unit:\s*/i, '');
      else if (!result.instructions) result.instructions = part;
    }
    return result;
  }
  for (const part of parts) {
    const match = part.match(/^(Dose|Frequency|Duration|Route|Instructions|Quantity unit):\s*(.*)$/i);
    if (!match) {
      if (!result.instructions) result.instructions = part;
      continue;
    }
    const key = match[1].toLowerCase();
    const val = match[2].trim();
    if (key === 'dose') result.dosage = val;
    if (key === 'frequency') result.frequency = val;
    if (key === 'duration') result.duration = val;
    if (key === 'route') result.route = ROUTES.find(([, label]) => label.toLowerCase() === val.toLowerCase())?.[0] || val.toLowerCase();
    if (key === 'instructions') result.instructions = val;
    if (key === 'quantity unit') result.quantityUnit = val;
  }
  return result;
}

function dosageSuggestions(strength?: string): string[] {
  const value = strength?.trim() || '';
  const liquid = value.match(/^(\d+(?:\.\d+)?)\s*(mcg|μg|ug|mg|g|iu|units?)\s*(?:\/|per)\s*(\d+(?:\.\d+)?)\s*ml$/i);
  if (liquid) {
    const baseVolume = Number(liquid[3]);
    return [0.5, 1, 1.5, 2, 2.5, 3].map(multiplier => {
      const amount = baseVolume * multiplier;
      return `${Number.isInteger(amount) ? amount : Number(amount.toFixed(2))} mL`;
    });
  }
  const plusCompound = value.match(/^(\d+(?:\.\d+)?)\s*(?:mg)?\s*\+\s*(\d+(?:\.\d+)?)\s*(?:mg)?$/i);
  if (plusCompound) return [1, 2, 3, 4].map(multiplier => `${Number(plusCompound[1]) * multiplier}/${Number(plusCompound[2]) * multiplier} mg`);
  const compound = value.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*(mcg|μg|ug|mg|g)$/i);
  if (compound) {
    const unit = compound[3].toLowerCase() === 'μg' ? 'mcg' : compound[3].toLowerCase();
    return [1, 2, 3, 4].map(multiplier => `${Number(compound[1]) * multiplier}/${Number(compound[2]) * multiplier} ${unit}`);
  }
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(mcg|μg|ug|mg|g|iu|units?)$/i);
  if (!match) return [];
  const unit = match[2].toLowerCase() === 'μg' ? 'mcg' : match[2].toLowerCase();
  const amounts = unit === 'mg' ? [250, 500, 1000, 1500] : [0.5, 1, 1.5, 2, 2.5, 3].map(multiplier => Number(match[1]) * multiplier);
  return [...new Set(amounts)].sort((a, b) => a - b).map(amount => `${amount} ${unit}`);
}

const inputClass = 'w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:ring-1 focus:ring-[var(--icon-green-text)]';

export function PrescriptionFields({ value, onChange, strength }: {
  value: PrescriptionDetails;
  onChange: (next: PrescriptionDetails) => void;
  strength?: string;
}) {
  const [durationSearch, setDurationSearch] = useState(value.duration || '');
  const [showDurations, setShowDurations] = useState(false);
  useEffect(() => setDurationSearch(value.duration || ''), [value.duration]);
  const durations = useMemo(() => [
    ...Array.from({ length: 30 }, (_, i) => `${i + 1} DAYS`),
    ...[1, 2, 3, 4, 6, 8, 12].map(weeks => `${weeks} WEEKS`),
    ...[1, 2, 3].map(months => `${months} MONTHS`),
    '24 HRS', '48 HRS',
  ].filter(option => option.toLowerCase().includes(durationSearch.toLowerCase())), [durationSearch]);
  const suggestions = useMemo(() => dosageSuggestions(strength), [strength]);
  const set = (patch: Partial<PrescriptionDetails>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)]/50 p-3">
      <div className="text-xs font-semibold text-[var(--text-primary)]">Prescription details</div>
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Dosage</label>
        <input className={inputClass} value={value.dosage} onChange={e => set({ dosage: e.target.value })} placeholder="e.g. 500 mg or 5 mL" />
        {suggestions.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{suggestions.map(option => <button type="button" key={option} onClick={() => set({ dosage: option })} className="rounded-md border border-[var(--border-color)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-card)]">{option.replace(/\s*(mg|mcg|g|iu|units?)$/i, '$1').toUpperCase()}</button>)}</div>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Frequency</label>
          <select className={inputClass} value={value.frequency} onChange={e => set({ frequency: e.target.value })}>
            <option value="">Select frequency</option>
            {FREQUENCIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div className="relative">
          <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Duration</label>
          <input className={inputClass} value={durationSearch} onFocus={() => setShowDurations(true)} onChange={e => { setDurationSearch(e.target.value); setShowDurations(true); set({ duration: e.target.value }); }} placeholder="Search or enter duration" />
          {showDurations && <div className="absolute z-20 mt-1 max-h-40 w-full overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] shadow-lg">
            {durations.map(option => <button type="button" key={option} onClick={() => { set({ duration: option }); setDurationSearch(option); setShowDurations(false); }} className="block w-full px-3 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-main)]">{option}</button>)}
            {durations.length === 0 && <div className="px-3 py-2 text-xs text-[var(--text-tertiary)]">Custom duration will be used</div>}
          </div>}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Instructions</label>
          <input className={inputClass} value={value.instructions} onChange={e => set({ instructions: e.target.value })} placeholder="Special instructions for the patient" />
        </div>
      </div>
    </div>
  );
}
