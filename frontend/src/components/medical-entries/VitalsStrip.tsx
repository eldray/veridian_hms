import React from 'react';
import { Activity, Droplets, Gauge, Heart, Ruler, Thermometer, Weight, Wind } from 'lucide-react';
import { evaluateVitals, type VitalFlags, type VitalLevel } from '../../utils/vitalFlags';

interface VitalsStripProps {
  /** The visit's latest vitals record, or null when nothing has been taken yet. */
  vitals: any | null;
  /** Shown when there are no vitals, so staff know the strip is working and the data is simply absent. */
  emptyLabel?: string;
  className?: string;
  /** Severity per reading. Defaults to the shared thresholds (`evaluateVitals`). */
  flags?: VitalFlags;
}

const COLOR: Record<'ok' | VitalLevel, string> = {
  ok: 'text-[var(--icon-green-text)]',
  warning: 'text-[var(--icon-yellow-text)]',
  critical: 'text-[var(--icon-red-text)]',
};

const has = (v: unknown) => v !== null && v !== undefined && v !== '';

/**
 * The vitals strip used on Medical Entries: icon, value and label for each reading in a simple card.
 * Blood pressure, temperature, pulse and SpO2 are coloured (green normal, yellow or red when abnormal);
 * the other readings stay in the normal text colour.
 */
export const VitalsStrip: React.FC<VitalsStripProps> = ({
  vitals,
  emptyLabel = 'No vitals recorded for this visit yet',
  className = '',
  flags,
}) => {
  const levels = flags ?? evaluateVitals(vitals).flags;
  const recordedAt = vitals?.recordedAt ? new Date(vitals.recordedAt) : null;
  const hasRecordedAt = recordedAt !== null && Number.isFinite(recordedAt.getTime());
  const tone = (present: boolean, level?: VitalLevel) => (!present ? 'text-[var(--text-tertiary)]' : COLOR[level ?? 'ok']);

  const tiles = vitals
    ? [
        { icon: <Gauge className="w-3.5 h-3.5 text-[var(--icon-blue-text)]" />, present: has(vitals.bloodPressure), value: vitals.bloodPressure, label: 'BP', color: tone(has(vitals.bloodPressure), levels.bp) },
        { icon: <Thermometer className="w-3.5 h-3.5 text-[var(--icon-yellow-text)]" />, present: has(vitals.temperature), value: `${vitals.temperature}°`, label: 'Temp', color: tone(has(vitals.temperature), levels.temp) },
        { icon: <Heart className="w-3.5 h-3.5 text-[var(--icon-red-text)]" />, present: has(vitals.pulse), value: vitals.pulse, label: 'Pulse', color: tone(has(vitals.pulse), levels.pulse) },
        { icon: <Wind className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />, present: has(vitals.respiration), value: vitals.respiration, label: 'Resp' },
        { icon: <Droplets className="w-3.5 h-3.5 text-[var(--icon-blue-text)]" />, present: has(vitals.spo2), value: `${vitals.spo2}%`, label: 'SpO₂', color: tone(has(vitals.spo2), levels.spo2) },
        { icon: <Weight className="w-3.5 h-3.5 text-[var(--icon-yellow-text)]" />, present: has(vitals.weight), value: `${vitals.weight}kg`, label: 'Weight' },
        { icon: <Ruler className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />, present: has(vitals.height), value: `${vitals.height}cm`, label: 'Height' },
        { icon: <Activity className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />, present: has(vitals.bmi), value: vitals.bmi, label: 'BMI' },
        { icon: <Activity className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />, present: has(vitals.muac), value: vitals.muac, label: 'MUAC' },
      ]
    : [];

  return (
    <div
      className={`bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-3 ${className}`}
      style={{ boxShadow: 'var(--shadow-sm)' }}
    >
      {vitals ? (
        <>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Latest recorded observations</span>
          {hasRecordedAt && recordedAt && (
            <time className="text-[10px] text-[var(--text-tertiary)]" dateTime={recordedAt.toISOString()}>
              {recordedAt.toLocaleString()}
            </time>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
          {tiles.map((t) => (
            <div key={t.label} className="flex flex-col items-center gap-0.5">
              {t.icon}
              <span className={`text-xs font-bold leading-tight ${t.color ?? (t.present ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]')}`}>
                {t.present ? t.value : '—'}
              </span>
              <span className="text-[9px] text-[var(--text-tertiary)] leading-tight">{t.label}</span>
            </div>
          ))}
        </div>
        </>
      ) : (
        <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-[var(--text-tertiary)]">
          <Activity className="w-3.5 h-3.5" /> {emptyLabel}
        </div>
      )}
    </div>
  );
};
