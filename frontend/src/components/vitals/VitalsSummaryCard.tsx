// src/components/vitals/VitalsSummaryCard.tsx
// The "current vitals" card: the latest readings as one compact row, with abnormal values tinted and the
// resulting alerts listed beneath. Shared by the Vital Signs page and the nursing workspace so both read
// the same way and use the same thresholds.
import React, { useMemo } from 'react';
import { Activity, AlertTriangle, CheckCircle, ChevronRight, Heart, Plus } from 'lucide-react';
import { Button } from '../ui';
import { VitalsStrip } from '../medical-entries/VitalsStrip';
import { formatDateTime } from '../../utils/dateFormat';
import { evaluateVitals } from '../../utils/vitalFlags';

interface VitalsSummaryCardProps {
  vitals: any | null;
  loading?: boolean;
  /** Shows a "Record" button when given (omit it where the entry form is already on the page). */
  onRecord?: () => void;
  /** Shows a "History" link when given. */
  onHistory?: () => void;
  className?: string;
}

export const VitalsSummaryCard: React.FC<VitalsSummaryCardProps> = ({ vitals, loading = false, onRecord, onHistory, className = '' }) => {
  const { flags, alerts } = useMemo(() => evaluateVitals(vitals), [vitals]);
  const hasCritical = alerts.some((a) => a.level === 'critical');
  const recordedBy = vitals?.User?.fullName || vitals?.recordedBy?.fullName;

  return (
    <section className={`overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] ${className}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-2.5">
        <Heart className="h-4 w-4 text-[var(--icon-purple-text)]" />
        <h3 className="text-xs font-semibold text-[var(--text-primary)]">Current vitals</h3>
        {vitals?.recordedAt && (
          <span className="text-[11px] text-[var(--text-tertiary)]">
            {formatDateTime(vitals.recordedAt)}{recordedBy ? ` · ${recordedBy}` : ''}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {vitals && (alerts.length > 0 ? (
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              hasCritical ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]' : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'
            }`}>
              <AlertTriangle className="h-3 w-3" />
              {alerts.length} alert{alerts.length !== 1 ? 's' : ''}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
              <CheckCircle className="h-3.5 w-3.5 text-[var(--icon-green-text)]" /> No alerts
            </span>
          ))}
          {vitals && onHistory && (
            <button onClick={onHistory} className="flex items-center gap-0.5 text-[11px] font-semibold text-[var(--icon-cyan-text)] hover:underline">
              History <ChevronRight className="h-3 w-3" />
            </button>
          )}
          {onRecord && <Button variant="soft" accent="cyan" size="sm" icon={Plus} onClick={onRecord}>Record</Button>}
        </div>
      </div>

      <div className="space-y-3 p-3 sm:p-4">
        {vitals ? (
          <VitalsStrip embedded vitals={vitals} flags={flags} />
        ) : (
          <div className="flex items-center justify-center gap-2 py-3 text-xs text-[var(--text-secondary)]">
            <Activity className="h-4 w-4 text-[var(--text-tertiary)]" />
            {loading ? 'Loading vitals…' : 'No vitals recorded for this visit yet.'}
            {!loading && onRecord && (
              <button onClick={onRecord} className="font-semibold text-[var(--icon-cyan-text)] hover:underline">Record the first vitals</button>
            )}
          </div>
        )}
        {alerts.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Clinical alerts">
            {alerts.map((a, i) => (
              <li
                key={i}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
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
    </section>
  );
};
