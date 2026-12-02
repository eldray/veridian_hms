// src/components/patients/PatientDetailsHeader.tsx
import { User, Edit, Plus, ArrowLeft, Folder } from 'lucide-react';
import { PatientAvatar } from './PatientAvatar';

interface PatientDetailsHeaderProps {
  patient: any;
  canEdit: boolean;
  canCreateAttendance: boolean;
  onEdit: () => void;
  onNewAttendance: () => void;
  onBack: () => void;
}

export const PatientDetailsHeader: React.FC<PatientDetailsHeaderProps> = ({
  patient,
  canEdit,
  canCreateAttendance,
  onEdit,
  onNewAttendance,
  onBack
}) => {
  return (
    <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 text-[var(--text-primary)] shadow-sm sm:p-4">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            onClick={onBack}
            className="shrink-0 rounded-lg p-2 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)]"
            aria-label="Go back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <PatientAvatar patient={patient} size="lg" className="shrink-0 rounded-xl border border-[var(--border-color)] shadow-sm" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold text-[var(--text-primary)] sm:text-xl">{patient.fullName}</h1>
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-[var(--text-secondary)] sm:flex sm:flex-wrap sm:items-center sm:gap-x-3 sm:text-sm">
              <div className="flex min-w-0 items-center gap-1">
                <Folder className="h-4 w-4 shrink-0" />
                <span className="truncate font-mono font-semibold">{patient.folderNumber}</span>
              </div>
              <div className="flex min-w-0 items-center gap-1">
                <User className="h-4 w-4 shrink-0" />
                <span className="capitalize">{patient.gender}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="font-semibold">Age:</span>
                <span>{patient.age} years</span>
              </div>
            </div>
          </div>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:shrink-0">
          {canCreateAttendance && (
            <button
              onClick={onNewAttendance}
              className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--icon-green-bg)] px-3 py-2 text-sm font-semibold text-[var(--icon-green-text)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)] sm:flex-none"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>New Visit</span>
            </button>
          )}
          {canEdit && (
            <button
              onClick={onEdit}
              className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-subtle)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)] sm:flex-none"
            >
              <Edit className="h-4 w-4 shrink-0" />
              <span>Edit</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};