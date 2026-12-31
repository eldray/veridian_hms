import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

type AbscondmentModalProps = {
  isOpen: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  isLoading?: boolean;
};

export const AbscondmentModal: React.FC<AbscondmentModalProps> = ({
  isOpen, notes, onNotesChange, onClose, onConfirm, isLoading = false,
}) => {
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-start sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto overscroll-contain"
      role="dialog" aria-modal="true" aria-labelledby="abscondment-title">
      <div className="w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border shadow-2xl"
        style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
        <div className="flex items-start justify-between border-b p-5" style={{ borderColor: 'var(--border-color)' }}>
          <div className="flex items-start gap-3">
            <span className="rounded-xl p-2" style={{ background: 'var(--icon-yellow-bg)', color: 'var(--icon-yellow-text)' }}>
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <h2 id="abscondment-title" className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Mark patient as absconded</h2>
              <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                Confirm that the patient left the facility without authorization. The encounter will be closed as Absconded and any occupied bed will be released. The patient’s registration record will remain active.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={isLoading} aria-label="Close dialog"
            className="rounded-lg p-1.5 disabled:opacity-40" style={{ color: 'var(--text-secondary)' }}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-2 p-5">
          <label htmlFor="abscondment-notes" className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Circumstances, last-seen details and contact attempts <span className="font-normal" style={{ color: 'var(--text-tertiary)' }}>(optional)</span>
          </label>
          <textarea id="abscondment-notes" value={notes} onChange={e => onNotesChange(e.target.value)}
            rows={4} maxLength={4000} disabled={isLoading}
            placeholder="Record when the patient was last seen, who was contacted and any known circumstances…"
            className="w-full resize-y rounded-lg border px-3 py-2.5 text-sm"
            style={{ background: 'var(--bg-main)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} />
        </div>
        <div className="flex flex-col-reverse gap-2 border-t p-5 sm:flex-row sm:justify-end" style={{ borderColor: 'var(--border-color)' }}>
          <button type="button" onClick={onClose} disabled={isLoading}
            className="rounded-lg border px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>Cancel</button>
          <button type="button" onClick={onConfirm} disabled={isLoading}
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            style={{ background: 'var(--icon-yellow-text)' }}>
            {isLoading ? 'Recording…' : 'Confirm Abscondment'}
          </button>
        </div>
      </div>
    </div>
  );
};
