import React from 'react';
import { Activity, Droplets, Gauge, Heart, Ruler, Thermometer, Weight, Wind } from 'lucide-react';
import { formatDate } from '../../utils/dateFormat';
import { parseBloodPressure } from '../../utils/familyPlanningMethods';
import type { VitalFlags, VitalLevel } from '../../utils/vitalFlags';

interface VitalsStripProps {
  /** The visit's latest vitals record, or null when nothing has been taken yet. */
  vitals: any | null;
  /** Shown when there are no vitals, so staff know the strip is working and the data is simply absent. */
  emptyLabel?: string;
  className?: string;
  /**
   * Severity per reading (see `evaluateVitals`). Tiles are tinted yellow for a warning and red for a
   * critical value. When omitted, only a raised blood pressure (140/90 or above) is highlighted.
   */
  flags?: VitalFlags;
  /** Render the tiles only, without the outer card or the "Recorded" footer, for use inside another card. */
  embedded?: boolean;
}

const TILE_TONE: Record<VitalLevel, { box: string; value: string }> = {
  warning: { box: 'bg-[var(--icon-yellow-bg)]', value: 'text-[var(--icon-yellow-text)]' },
  critical: { box: 'bg-[var(--icon-red-bg)]', value: 'text-[var(--icon-red-text)]' },
};

/**
 * Compact vitals row used on entry pages (Antenatal, Family Planning) and in the nursing workspace.
 * Eight tiles in a single row on wide screens, four by two on narrow ones.
 */
export const VitalsStrip: React.FC<VitalsStripProps> = ({
  vitals,
  emptyLabel = 'No vitals recorded for this visit yet',
  className = '',
  flags,
  embedded = false,
}) => {
  const bp = parseBloodPressure(vitals?.bloodPressure);
  const bpHigh = !!bp && (bp.systolic >= 140 || bp.diastolic >= 90);
  const bpLevel: VitalLevel | undefined = flags ? flags.bp : bpHigh ? 'critical' : undefined;

  const tiles = vitals
    ? [
        { icon: Gauge, color: 'text-[var(--icon-cyan-text)]', value: vitals.bloodPressure || '—', label: bpLevel ? 'BP · abnormal' : 'BP', level: bpLevel },
        { icon: Thermometer, color: 'text-[var(--icon-orange-text)]', value: vitals.temperature ? `${vitals.temperature}°` : '—', label: 'Temp', level: flags?.temp },
        { icon: Heart, color: 'text-[var(--icon-red-text)]', value: vitals.pulse || '—', label: 'Pulse', level: flags?.pulse },
        { icon: Wind, color: 'text-[var(--icon-green-text)]', value: vitals.respiration || '—', label: 'Resp' },
        { icon: Droplets, color: 'text-[var(--icon-blue-text)]', value: vitals.spo2 ? `${vitals.spo2}%` : '—', label: 'SpO₂', level: flags?.spo2 },
        { icon: Weight, color: 'text-[var(--icon-yellow-text)]', value: vitals.weight ? `${vitals.weight}kg` : '—', label: 'Weight' },
        { icon: Ruler, color: 'text-[var(--icon-cyan-text)]', value: vitals.height ? `${vitals.height}cm` : '—', label: 'Height' },
        { icon: Activity, color: 'text-[var(--icon-purple-text)]', value: vitals.bmi || '—', label: 'BMI' },
      ]
    : [];

  const body = vitals ? (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
      {tiles.map(({ icon: Icon, color, value, label, level }) => (
        <div
          key={label}
          className={`flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 ${level ? TILE_TONE[level].box : embedded ? 'bg-[var(--bg-main)]' : ''}`}
        >
          <Icon className={`h-3.5 w-3.5 ${level ? TILE_TONE[level].value : color}`} />
          <span className={`text-sm font-bold leading-tight ${level ? TILE_TONE[level].value : 'text-[var(--text-primary)]'}`}>{value}</span>
          <span className="text-[10px] leading-tight text-[var(--text-tertiary)]">{label}</span>
        </div>
      ))}
    </div>
  ) : (
    <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-[var(--text-tertiary)]">
      <Activity className="h-3.5 w-3.5" /> {emptyLabel}
    </div>
  );

  if (embedded) return <div className={className}>{body}</div>;

  return (
    <div
      className={`bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-3 ${className}`}
      style={{ boxShadow: 'var(--shadow-sm)' }}
    >
      {body}
      {vitals && (vitals.recordedAt || vitals.createdAt) && (
        <p className="mt-2 text-center text-[10px] text-[var(--text-tertiary)]">
          Recorded {formatDate(vitals.recordedAt || vitals.createdAt)}
        </p>
      )}
    </div>
  );
};
