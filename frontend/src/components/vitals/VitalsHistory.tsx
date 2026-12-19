import { formatDate } from '../../utils/dateFormat';
import React from 'react';
import { Edit2, Trash2, Weight, Ruler } from 'lucide-react';
import type { Vitals } from '../../types';
import { evaluateVitals, toReading, type VitalKey } from '../../utils/vitalFlags';

interface VitalsHistoryProps {
  vitals: Vitals[];
  /** Omit both for a read-only history (e.g. the attendance page). */
  onEdit?: (vitals: Vitals) => void;
  onDelete?: (vitals: Vitals) => void;
  isLoading?: boolean;
}

export const VitalsHistory: React.FC<VitalsHistoryProps> = ({ 
  vitals, 
  onEdit, 
  onDelete, 
  isLoading = false 
}) => {
  const getRecordedBy = (vitals: Vitals): string => {
    // API relation normalization may expose Prisma's User relation as either
    // "User" or "user", depending on the endpoint/response path.
    const record = vitals as Vitals & {
      User?: { fullName?: string | null; username?: string | null } | null;
      user?: { fullName?: string | null; username?: string | null } | null;
      recordedBy?: string | { fullName?: string | null; username?: string | null };
    };
    const relation = record.User || record.user ||
      (typeof record.recordedBy === 'object' ? record.recordedBy : undefined);
    if (relation?.fullName?.trim()) return relation.fullName;
    if (relation?.username?.trim()) return relation.username;
    if (typeof record.recordedBy === 'string' && record.recordedBy.trim() &&
        record.recordedBy !== record.recordedById) return record.recordedBy;
    return 'Staff record unavailable';
  };

  const getBMI = (record: Vitals): string | null => {
    const storedBMI = Number(record.bmi);
    if (Number.isFinite(storedBMI) && storedBMI > 0) return storedBMI.toFixed(1);
    const weight = Number(record.weight);
    const heightCm = Number(record.height);
    if (!Number.isFinite(weight) || weight <= 0 ||
        !Number.isFinite(heightCm) || heightCm <= 0) return null;
    return (weight / Math.pow(heightCm / 100, 2)).toFixed(1);
  };

  // Colours come from the same thresholds as the nursing workspace and the Vital Signs page, so a reading
  // is never "red" in one place and normal in another. Only abnormal values are tinted.
  const FLAG_FOR: Record<string, { key: VitalKey; field: string }> = {
    bloodPressure: { key: 'bp', field: 'bloodPressure' },
    temperature: { key: 'temp', field: 'temperature' },
    pulse: { key: 'pulse', field: 'pulse' },
    spo2: { key: 'spo2', field: 'spo2' },
  };
  const getStatusColor = (type: string, value: any): string => {
    if (value === null || value === undefined || value === '') return 'text-[var(--text-secondary)]';
    if (type === 'respiration') {
      const n = toReading(value);
      return n !== null && (n < 12 || n > 20) ? 'font-bold text-[var(--icon-yellow-text)]' : 'text-[var(--text-primary)]';
    }
    const target = FLAG_FOR[type];
    if (!target) return 'text-[var(--text-secondary)]';
    const level = evaluateVitals({ [target.field]: value }).flags[target.key];
    if (level === 'critical') return 'font-bold text-[var(--icon-red-text)]';
    if (level === 'warning') return 'font-bold text-[var(--icon-yellow-text)]';
    return 'text-[var(--text-primary)]';
  };

  if (vitals.length === 0) {
    return (
      <div className="bg-[var(--bg-card)] rounded-lg border border-[var(--border-color)] p-6 text-center">
        <div className="text-[var(--text-tertiary)] text-sm">No vitals recorded for this visit</div>
      </div>
    );
  }

  return (
    <div className="bg-[var(--bg-card)] rounded-lg border border-[var(--border-color)] text-[var(--text-primary)]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border-color)]">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Vitals History ({vitals.length})</h3>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-[var(--bg-main)]">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Time</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">BP</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Temp</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Pulse</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Resp</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">SpO2</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Weight</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Height</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">MUAC (cm)</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">BMI</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Recorded By</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-color)]">
            {vitals.slice().reverse().map((vitalsRecord, index) => (
              <tr key={vitalsRecord.id || index} className="hover:bg-[var(--bg-main)]">
                {/* Time */}
                <td className="px-3 py-3 whitespace-nowrap">
                  <div className="text-sm text-[var(--text-primary)]">
                    {formatDate(vitalsRecord.recordedAt)}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {new Date(vitalsRecord.recordedAt).toLocaleTimeString([], { 
                      hour: '2-digit', 
                      minute: '2-digit' 
                    })}
                  </div>
                </td>

                {/* Blood Pressure */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.bloodPressure ? (
                    <div className={`text-sm font-medium ${getStatusColor('bloodPressure', vitalsRecord.bloodPressure)}`}>
                      {vitalsRecord.bloodPressure}
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Temperature */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.temperature != null ? (
                    <div className={`text-sm font-medium ${getStatusColor('temperature', vitalsRecord.temperature)}`}>
                      {vitalsRecord.temperature}°C
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Pulse */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.pulse != null ? (
                    <div className={`text-sm font-medium ${getStatusColor('pulse', vitalsRecord.pulse)}`}>
                      {vitalsRecord.pulse}
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Respiration */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.respiration != null ? (
                    <div className={`text-sm font-medium ${getStatusColor('respiration', vitalsRecord.respiration)}`}>
                      {vitalsRecord.respiration}
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* SpO2 */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.spo2 != null ? (
                    <div className={`text-sm font-medium ${getStatusColor('spo2', vitalsRecord.spo2)}`}>
                      {vitalsRecord.spo2}%
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Weight */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.weight != null ? (
                    <div className="flex items-center gap-1 text-sm text-[var(--text-primary)]">
                      <Weight className="w-3 h-3 text-[var(--text-tertiary)]" />
                      {vitalsRecord.weight} kg
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Height */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.height != null ? (
                    <div className="flex items-center gap-1 text-sm text-[var(--text-primary)]">
                      <Ruler className="w-3 h-3 text-[var(--text-tertiary)]" />
                      {vitalsRecord.height} cm
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* MUAC */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {vitalsRecord.muac !== undefined && vitalsRecord.muac !== null ? (
                    <div className="text-sm font-medium text-[var(--text-primary)]">{vitalsRecord.muac} cm</div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* BMI */}
                <td className="px-3 py-3 whitespace-nowrap">
                  {getBMI(vitalsRecord) ? (
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {getBMI(vitalsRecord)}
                    </div>
                  ) : (
                    <span className="text-sm text-[var(--text-tertiary)]">-</span>
                  )}
                </td>

                {/* Recorded By */}
                <td className="px-3 py-3 whitespace-nowrap">
                  <div className="text-sm text-[var(--text-primary)]">
                    {getRecordedBy(vitalsRecord)}
                  </div>
                </td>

                {/* Actions */}
                <td className="px-3 py-3 whitespace-nowrap">
                  <div className="flex items-center gap-1">
                    {onEdit && <button
                      onClick={() => onEdit(vitalsRecord)}
                      disabled={isLoading}
                      className="p-1 text-[var(--vital-info)] hover:bg-[var(--icon-cyan-bg)] rounded transition-colors disabled:opacity-50"
                      title="Edit vitals"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>}
                    {onDelete && <button
                      onClick={() => onDelete(vitalsRecord)}
                      disabled={isLoading}
                      className="p-1 text-[var(--vital-bad)] hover:bg-[var(--icon-red-bg)] rounded transition-colors disabled:opacity-50"
                      title="Delete vitals"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Notes section */}
      {vitals.some(v => v.notes) && (
        <div className="px-4 py-3 border-t border-[var(--border-color)] bg-[var(--bg-main)]">
          <div className="text-xs text-[var(--text-secondary)]">
            <strong>Notes:</strong> Some records include additional clinical notes. 
            Click the edit button to view full details.
          </div>
        </div>
      )}
    </div>
  );
};