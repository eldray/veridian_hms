import React from 'react';
import { Activity, Droplets, Gauge, Heart, Ruler, Thermometer, Weight, Wind } from 'lucide-react';
import { formatDate } from '../../utils/dateFormat';
import { parseBloodPressure } from '../../utils/familyPlanningMethods';

interface VitalsStripProps {
  /** The visit's latest vitals record, or null when nothing has been taken yet. */
  vitals: any | null;
  /** Shown when there are no vitals, so staff know the strip is working and the data is simply absent. */
  emptyLabel?: string;
  className?: string;
}

/**
 * Compact vitals row used under the patient banner on entry pages (the same readings Antenatal and
 * Medical Entries show). A raised blood pressure is tinted so it is noticed before choosing a method.
 */
export const VitalsStrip: React.FC<VitalsStripProps> = ({
  vitals,
  emptyLabel = 'No vitals recorded for this visit yet',
  className = '',
}) => {
  const bp = parseBloodPressure(vitals?.bloodPressure);
  const bpHigh = !!bp && (bp.systolic >= 140 || bp.diastolic >= 90);

  const tiles = vitals
    ? [
        { icon: <Gauge className={`w-3.5 h-3.5 ${bpHigh ? 'text-[var(--icon-red-text)]' : 'text-[var(--icon-cyan-text)]'}`} />, value: vitals.bloodPressure || '—', label: bpHigh ? 'BP · high' : 'BP', alert: bpHigh },
        { icon: <Thermometer className="w-3.5 h-3.5 text-[var(--icon-orange-text)]" />, value: vitals.temperature ? `${vitals.temperature}°` : '—', label: 'Temp' },
        { icon: <Heart className="w-3.5 h-3.5 text-[var(--icon-red-text)]" />, value: vitals.pulse || '—', label: 'Pulse' },
        { icon: <Wind className="w-3.5 h-3.5 text-[var(--icon-green-text)]" />, value: vitals.respiration || '—', label: 'Resp' },
        { icon: <Droplets className="w-3.5 h-3.5 text-[var(--icon-blue-text)]" />, value: vitals.spo2 ? `${vitals.spo2}%` : '—', label: 'SpO₂' },
        { icon: <Weight className="w-3.5 h-3.5 text-[var(--icon-yellow-text)]" />, value: vitals.weight ? `${vitals.weight}kg` : '—', label: 'Weight' },
        { icon: <Ruler className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />, value: vitals.height ? `${vitals.height}cm` : '—', label: 'Height' },
        { icon: <Activity className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />, value: vitals.bmi || '—', label: 'BMI' },
      ]
    : [];

  return (
    <div
      className={`bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-3 ${className}`}
      style={{ boxShadow: 'var(--shadow-sm)' }}
    >
      {vitals ? (
        <>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
            {tiles.map((tile) => (
              <div
                key={tile.label}
                className={`flex flex-col items-center gap-0.5 rounded-lg py-1 ${tile.alert ? 'bg-[var(--icon-red-bg)]' : ''}`}
              >
                {tile.icon}
                <span className="text-xs font-bold leading-tight text-[var(--text-primary)]">{tile.value}</span>
                <span className="text-[9px] text-[var(--text-tertiary)] leading-tight">{tile.label}</span>
              </div>
            ))}
          </div>
          {(vitals.recordedAt || vitals.createdAt) && (
            <p className="mt-2 text-center text-[10px] text-[var(--text-tertiary)]">
              Recorded {formatDate(vitals.recordedAt || vitals.createdAt)}
            </p>
          )}
        </>
      ) : (
        <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-[var(--text-tertiary)]">
          <Activity className="w-3.5 h-3.5" /> {emptyLabel}
        </div>
      )}
    </div>
  );
};
