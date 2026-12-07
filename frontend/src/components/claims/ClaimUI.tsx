// Shared building blocks for the claim edit screens (NHIS / Private / Corporate).
// Layout follows the NHIA "UPDATE CLAIM" form: teal section cards, underlined fields,
// numbered teal bars for Diagnoses / Investigations / Medicines, Cancel / SAVE footer.
import React from 'react';
import { formatDate } from '../../utils/dateFormat';
import { ChevronsDown, Lock, X, Check, Search, Calendar, RefreshCw } from 'lucide-react';

export const TEAL = '#009688';

export const ClaimFrame: React.FC<{
  title: string;
  subtitle?: string;
  status?: React.ReactNode;
  onClose: () => void;
  onRefresh?: () => void;
  onFinalize?: () => void;
  finalizing?: boolean;
  onCollapse?: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ title, subtitle, status, onClose, onRefresh, onFinalize, finalizing, onCollapse, maxWidth = '1440px', children }) => (
  <div className="min-h-screen bg-[var(--bg-main)] py-5 px-3 sm:px-5 text-[var(--text-primary)]">
    <div className="w-full mx-auto bg-[var(--bg-card)] border border-[var(--border-color)] shadow-sm" style={{ maxWidth }}>
      <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)] bg-[var(--bg-card)] sticky top-0 z-20">
        <div>
          <h1 className="text-[22px] tracking-wide uppercase">{title}</h1>
          {subtitle && <p className="text-xs text-[var(--text-secondary)] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {status}
          {onRefresh && (
            <button type="button" onClick={onRefresh} title="Refresh claim form" aria-label="Refresh claim form" className="w-12 h-9 border border-[var(--border-color)] rounded text-[var(--text-secondary)] hover:bg-[var(--bg-main)] flex items-center justify-center">
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
          {onCollapse && (
            <button type="button" onClick={onCollapse} title="Collapse / expand tables" className="w-12 h-9 border border-[var(--border-color)] rounded text-[var(--text-secondary)] hover:bg-[var(--bg-main)] flex items-center justify-center">
              <ChevronsDown className="w-4 h-4" />
            </button>
          )}
          {onFinalize && (
            <button type="button" onClick={onFinalize} disabled={finalizing} title="Save & finalize (lock claim)" className="w-12 h-9 border border-[var(--border-color)] rounded text-[var(--text-secondary)] hover:bg-[var(--bg-main)] flex items-center justify-center disabled:opacity-50">
              <Lock className="w-4 h-4" />
            </button>
          )}
          <button type="button" onClick={onClose} title="Close" className="w-12 h-9 border border-[var(--border-color)] rounded text-[var(--text-secondary)] hover:bg-[var(--bg-main)] flex items-center justify-center">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="p-5 space-y-5 bg-[var(--bg-main)]">{children}</div>
    </div>
  </div>
);

export const ClaimCard: React.FC<{ title: string; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, action, className = '', children }) => (
  <section className={`bg-[var(--bg-card)] shadow-sm ${className}`}>
    <div className="px-4 py-2.5 text-white text-sm font-medium flex items-center justify-between" style={{ background: TEAL }}>
      <span>{title}</span>
      {action}
    </div>
    <div className="p-4">{children}</div>
  </section>
);

/** Label above, value below, dotted underline – like the NHIA inputs. */
export const UField: React.FC<{
  label: string; value: string; onChange?: (v: string) => void; type?: string; disabled?: boolean; placeholder?: string;
  icon?: 'search' | 'calendar'; hint?: string; error?: string; className?: string;
}> = ({ label, value, onChange, type = 'text', disabled, placeholder, icon, hint, error, className = '' }) => (
  <div className={className}>
    <label className="block text-[11px] text-[var(--text-secondary)] mb-0.5">{label}</label>
    <div className={`flex items-center border-b border-dotted ${disabled ? 'border-[var(--border-color)]' : 'border-[var(--text-tertiary)]'}`}>
      <input
        type={type}
        value={value}
        placeholder={placeholder ?? label}
        disabled={disabled || !onChange}
        onChange={e => onChange?.(e.target.value)}
        className="w-full bg-transparent py-1.5 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none disabled:text-[var(--text-secondary)]"
      />
      {icon === 'search' && <Search className="w-3.5 h-3.5 text-[var(--text-tertiary)]" />}
      {icon === 'calendar' && <Calendar className="w-3.5 h-3.5 text-[var(--text-secondary)]" />}
    </div>
    {error ? (
      <p className="text-[11px] text-red-500 mt-1">{error}</p>
    ) : hint ? (
      <p className="text-[11px] text-[var(--text-secondary)] mt-1">{hint}</p>
    ) : null}
  </div>
);

export const CheckItem: React.FC<{ label: string; checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean }> = ({ label, checked, onChange, disabled }) => (
  <label className={`inline-flex items-center gap-2 text-[15px] ${disabled ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)] cursor-pointer'}`}>
    <span
      className="w-5 h-5 border rounded-sm flex items-center justify-center shrink-0"
      style={checked ? { background: 'var(--icon-cyan-text)', borderColor: 'var(--icon-cyan-text)' } : { borderColor: 'var(--border-color)' }}
    >
      {checked && <Check className="w-3.5 h-3.5 text-white" />}
    </span>
    <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={e => onChange?.(e.target.checked)} />
    {label}
  </label>
);

/** Numbered teal bar with an optional table body ("2 DIAGNOSES"). */
export const ListSection: React.FC<{
  n?: number; title: string; count: number; emptyText?: string; action?: React.ReactNode; open?: boolean; children?: React.ReactNode;
}> = ({ title, count, emptyText, action, open = true, children }) => {
  if (count === 0 && emptyText) {
    return (
      <div className="text-white text-sm px-4 py-2.5 flex items-center justify-between" style={{ background: TEAL }}>
        <span className="uppercase">{emptyText}</span>
        {action}
      </div>
    );
  }
  return (
    <section className="bg-[var(--bg-card)] shadow-sm">
      <div className="text-white text-sm px-4 py-2.5 flex items-center justify-between uppercase" style={{ background: TEAL }}>
        <span>{count} {title}</span>
        {action}
      </div>
      {open && <div className="overflow-x-auto px-1 pb-2">{children}</div>}
    </section>
  );
};

export const TH: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <th className={`px-3 py-3 text-left text-[12px] font-normal uppercase text-[var(--text-secondary)] ${className}`}>{children}</th>
);

export const Hint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[12px] leading-snug text-justify text-[var(--icon-yellow-text)]">{children}</p>
);

export const ClaimFooter: React.FC<{ onCancel: () => void; onSave?: () => void; saving?: boolean; saveLabel?: string; extra?: React.ReactNode }> = ({ onCancel, onSave, saving, saveLabel = 'SAVE', extra }) => (
  <div className="flex justify-end items-center gap-3 pt-4 bg-[var(--bg-card)] px-5 py-4 border-t border-[var(--border-color)]">
    {extra}
    <button type="button" onClick={onCancel} className="px-8 py-2 border border-[var(--icon-red-text)] text-[var(--icon-red-text)] rounded text-[15px] hover:bg-[var(--icon-red-bg)] transition-colors">Cancel</button>
    {onSave && (
      <button type="button" onClick={onSave} disabled={saving} className="px-6 py-2 border border-[var(--icon-cyan-text)] text-[var(--icon-cyan-text)] rounded text-[15px] flex items-center gap-2 hover:bg-[var(--icon-cyan-bg)] disabled:opacity-50 transition-colors">
        <Check className="w-4 h-4" /> {saving ? 'SAVING…' : saveLabel}
      </button>
    )}
  </div>
);

/** National specialty registry; facility eligibility is applied before showing the picker. */
export const NHIS_SPECIALTY_REGISTRY = ['ASUR', 'DENT', 'ENTH', 'MEDI', 'OBGY', 'ONNU', 'OPDC', 'OPHT', 'ORTH', 'NSUR', 'PAED', 'PSUR', 'RSUR', 'ZOOM'] as const;
const nhisFacilityLevel = String(import.meta.env?.VITE_NHIS_FACILITY_LEVEL ?? 'PRIMARY').toUpperCase();
const primaryNsurCodes = new Set(
  String(import.meta.env?.VITE_NHIS_PRIMARY_NSUR_GDRG_CODES ?? '')
    .split(',')
    .map(code => code.trim().toUpperCase())
    .filter(code => /^NSUR\\d{1,2}[A-Z]$/.test(code))
);
/**
 * Fuo is primary by default. ONNU is held back at primary level. NSUR appears only when
 * NHIA-confirmed primary-level G-DRGs have been explicitly configured. For another facility,
 * set VITE_NHIS_FACILITY_LEVEL and (where applicable) VITE_NHIS_PRIMARY_NSUR_GDRG_CODES.
 */
export const SPECIALTIES = NHIS_SPECIALTY_REGISTRY.filter(code =>
  nhisFacilityLevel !== 'PRIMARY' ||
  (code !== 'ONNU' && (code !== 'NSUR' || primaryNsurCodes.size > 0))
);

export const ATTENDANCE_OPTIONS: { code: string; label: string }[] = [
  { code: 'CFU', label: 'Chronic Follow-up' },
  { code: 'EAE', label: 'Emergency/Acute Episode' },
  { code: 'ANC', label: 'Ante-natal' },
  { code: 'PNC', label: 'Post-natal' },
];

export const fmtDate = (d?: string | Date | null) => {
  if (!d) return '';
  const x = new Date(d);
  return Number.isNaN(+x) ? String(d) : formatDate(x);
};
