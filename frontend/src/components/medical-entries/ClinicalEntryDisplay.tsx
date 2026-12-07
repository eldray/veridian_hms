// src/components/medical-entries/ClinicalEntryDisplay.tsx
//
// Read-only layouts for the history and examination entries. Editing stays in the
// per-field pop-ups; these components only structure what was recorded.

import React from 'react';

/** One titled entry with its own Add / Edit button. */
export const EntryBlock: React.FC<{
  title: string;
  recorded: boolean;
  onEdit: () => void;
  disabled?: boolean;
  note?: string;
  children: React.ReactNode;
}> = ({ title, recorded, onEdit, disabled, note, children }) => (
  <section className="overflow-hidden rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
    <header className="flex items-center gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-1.5">
      <h3 className="text-xs font-bold text-[var(--text-primary)]">{title}</h3>
      {note && <span className="text-[10px] text-[var(--text-secondary)]">{note}</span>}
      <button type="button" onClick={onEdit} disabled={disabled} aria-label={`${recorded ? 'Edit' : 'Add'} ${title}`}
        className="ml-auto rounded-md border border-[var(--border-color)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] disabled:opacity-50">
        {recorded ? 'Edit' : '+ Add'}
      </button>
    </header>
    <div className="px-3 py-2.5">
      {recorded ? children : <p className="text-xs text-[var(--text-tertiary)]">Not recorded</p>}
    </div>
  </section>
);

const formatClinicalValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(formatClinicalValue).filter((item) => item !== '—').join(', ') || '—';
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== null && nested !== undefined && nested !== '')
      .map(([key, nested]) => `${key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())}: ${formatClinicalValue(nested)}`)
      .join(' · ') || '—';
  }
  return String(value);
};

export const NarrativeText: React.FC<{ text: unknown }> = ({ text }) => (
  <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--text-primary)]">{formatClinicalValue(text)}</p>
);

export const ComplaintList: React.FC<{ value: string }> = ({ value }) => (
  <ul className="flex flex-wrap gap-1.5">
    {formatClinicalValue(value).split(',').map((item) => item.trim()).filter(Boolean).map((item, index) => (
      <li key={`${item}-${index}`}
        className="rounded-md bg-[var(--icon-cyan-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--icon-cyan-text)]">
        {item}
      </li>
    ))}
  </ul>
);

const ODQ_LABELS = ['Onset', 'Duration', 'Quality', 'Severity', 'Associated', 'Aggravated by', 'Relieved by'];
const ODQ_PATTERN = new RegExp(`^(${ODQ_LABELS.join('|')}):\\s*([\\s\\S]*)$`, 'i');

/** ODQ is stored as "Onset: …; Duration: …". Anything not in that shape is shown as typed. */
export const OdqDetails: React.FC<{ value: string }> = ({ value }) => {
  const parsed: { label: string; text: string }[] = [];
  const other: string[] = [];
  value.split(';').map((part) => part.trim()).filter(Boolean).forEach((part) => {
    const match = part.match(ODQ_PATTERN);
    if (match) {
      const isUnspecifiedMedication = match[1].toLowerCase() === 'relieved by'
        && match[2].trim().toLowerCase() === 'medication (specify which)';
      parsed.push({
        label: match[1],
        text: isUnspecifiedMedication ? 'Medication (name not specified)' : match[2],
      });
    }
    // A semicolon inside an answer belongs to the answer before it.
    else if (parsed.length > 0) parsed[parsed.length - 1].text += `; ${part}`;
    else other.push(part);
  });
  return (
    <div className="space-y-2">
      {parsed.length > 0 && (
        <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          {parsed.map((item) => (
            <div key={item.label} className="rounded-md border border-[var(--border-color)] px-2.5 py-1.5">
              <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{item.label}</dt>
              <dd className="break-words text-xs font-semibold text-[var(--text-primary)]">{item.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {other.length > 0 && <NarrativeText text={other.join('; ')} />}
    </div>
  );
};

export const systemKey = (system: string) => system.toLowerCase().replace(/[^a-z]+/g, '_');

/** Recorded systems as a two-column table, in the same order as the entry form. */
export const SystemFindings: React.FC<{ systems: string[]; values: Record<string, unknown> }> = ({ systems, values }) => {
  const order = systems.map(systemKey);
  const labels = new Map(systems.map((system) => [systemKey(system), system]));
  const rows = Object.entries(values)
    .filter(([, value]) => formatClinicalValue(value) !== '—')
    .sort(([a], [b]) => (order.indexOf(a) + 1 || order.length + 1) - (order.indexOf(b) + 1 || order.length + 1));
  return (
    <dl className="divide-y divide-[var(--border-color)] overflow-hidden rounded-md border border-[var(--border-color)]">
      {rows.map(([key, value]) => (
        <div key={key} className="grid grid-cols-1 sm:grid-cols-[160px_minmax(0,1fr)]">
          <dt className="bg-[var(--bg-main)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            {labels.get(key) || key.replace(/_/g, ' ')}
          </dt>
          <dd className="whitespace-pre-wrap break-words px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)]">{formatClinicalValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
};