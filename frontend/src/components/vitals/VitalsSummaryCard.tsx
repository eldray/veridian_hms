// src/components/vitals/VitalsSummaryCard.tsx
// The latest vitals as the same simple strip Medical Entries shows, with any clinical alerts listed beneath
// it (only when a reading is abnormal). Used by the Vital Signs page and the nursing workspace.
import React, { useMemo } from 'react';
import { VitalsStrip } from '../medical-entries/VitalsStrip';
import { evaluateVitals } from '../../utils/vitalFlags';

interface VitalsSummaryCardProps {
  vitals: any | null;
  loading?: boolean;
  className?: string;
}

export const VitalsSummaryCard: React.FC<VitalsSummaryCardProps> = ({ vitals, loading = false, className = '' }) => {
  const { flags, alerts } = useMemo(() => evaluateVitals(vitals), [vitals]);

  return (
    <div className={className}>
      <VitalsStrip
        vitals={vitals}
        flags={flags}
        emptyLabel={loading ? 'Loading vitals…' : 'No vitals recorded for this visit yet'}
      />
      {alerts.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Clinical alerts">
          {alerts.map((a, i) => (
            <li
              key={i}
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                a.level === 'critical' ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]' : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {a.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
