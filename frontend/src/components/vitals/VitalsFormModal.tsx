// src/components/vitals/VitalsFormModal.tsx
// Modal shell around the shared vitals form, used to edit a record and by the nursing workspace.
// General vitals only. Antenatal findings (FHR, fundal height, presentation, G/P...) are entered from
// the Antenatal page (ANC visit form), not here.
import React, { useEffect } from 'react';
import { Heart, X } from 'lucide-react';
import { VitalsEntryForm } from './VitalsEntryForm';
import type { VitalsEntry } from '../../types';

interface VitalsFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (vitals: VitalsEntry) => void | Promise<void>;
  isLoading: boolean;
  initialData?: VitalsEntry;
  isEditing?: boolean;
  /** The patient's latest record, shown beside each field for comparison. */
  previous?: any | null;
  /** Kept so existing callers still compile; antenatal findings are entered on the Antenatal page. */
  isAntenatal?: boolean;
  attendanceId?: string | null;
  attendanceType?: string;
}

export const VitalsFormModal: React.FC<VitalsFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  isLoading,
  initialData,
  isEditing = false,
  previous,
}) => {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !isLoading) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isLoading, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/50 p-2 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vitals-modal-title"
        className="max-h-[calc(100dvh-1rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-lg sm:max-h-[calc(100dvh-2rem)]"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--icon-red-bg)]">
              <Heart className="h-4 w-4 text-[var(--icon-red-text)]" />
            </div>
            <div>
              <h2 id="vitals-modal-title" className="text-base font-bold text-[var(--text-primary)]">
                {isEditing ? 'Edit vitals' : 'Record vitals'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {isEditing ? 'Update the readings for this record' : 'Enter any readings that were taken'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isLoading}
            aria-label="Close"
            className="rounded-lg p-2 transition-colors hover:bg-[var(--bg-main)] disabled:opacity-50"
          >
            <X className="h-5 w-5 text-[var(--text-secondary)]" />
          </button>
        </div>

        <div className="p-4 sm:p-5">
          <VitalsEntryForm
            layout="modal"
            initialData={initialData}
            isEditing={isEditing}
            isLoading={isLoading}
            previous={isEditing ? null : previous}
            onSubmit={onSubmit}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );
};
