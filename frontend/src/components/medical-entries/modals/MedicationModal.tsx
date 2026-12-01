// src/components/medical-entries/modals/MedicationModal.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Search, Pill, AlertCircle, CheckCircle, ShieldAlert } from 'lucide-react';
import { useAttendanceStore } from '../../../store/attendanceStore';
import { useMedicalServicesStore } from '../../../store/medicalServicesStore';
import { useToast } from '../../../store/toastStore';
import { findContraindications, isBlocked, type AllergenClash } from '../../../data/allergens';
import { OrderModeToggle } from '../OrderModeToggle';

interface MedicationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  attendanceId: string | null;
  stockItems: any[];
  canAdd: boolean;
  userId?: string;
  /** The patient's recorded allergies. This is a UI gate: the API still accepts the line. */
  allergies?: Array<{ allergen?: string | null; reaction?: string | null; severity?: string | null }> | null;
  /** Swap the form to consumables without leaving the order flow. */
  onSwitchToConsumable?: () => void;
}

function useDebounced<T>(value: T, delay = 150): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

const FREQUENCIES = [
  { value: 'once',  label: 'Once daily' },
  { value: 'bd',    label: 'Twice daily (BD)' },
  { value: 'tds',   label: 'Three times daily (TDS)' },
  { value: 'qid',   label: 'Four times daily (QID)' },
  { value: 'stat',  label: 'STAT (immediately)' },
  { value: 'prn',   label: 'As needed (PRN)' },
  { value: 'nocte', label: 'At night (nocte)' },
  { value: 'mane',  label: 'In morning (mane)' },
];

const DURATION_OPTIONS = [...Array.from({ length: 30 }, (_, index) => index + 1), 60, 90].map(days => {
  const value = days === 1 ? '24 HRS' : days === 2 ? '48 HRS' : `${days} DAYS`;
  return { value, label: value, days };
});

const LIQUID_DOSE_OPTIONS = ['2.5 mL', '5 mL', '7.5 mL', '10 mL', '12.5 mL', '15 mL'];

const isLiquidMedication = (medication?: any): boolean => {
  const text = [medication?.name, medication?.category, medication?.dosageForm, medication?.form, medication?.strength]
    .filter(Boolean).join(' ').toLowerCase();
  return /\b(syrup|suspension|oral liquid)\b/.test(text) ||
    /\b\d+(?:\.\d+)?\s*(?:mcg|μg|ug|mg|g|iu|units?)\s*(?:\/|per)\s*\d+(?:\.\d+)?\s*ml\b/i.test(text);
};

const getDosageSuggestions = (strength?: string, medicationName?: string): string[] => {
  const value = [strength, medicationName].filter(Boolean).join(' ').trim();
  if (!value) return [];
  if (/\b(syrup|suspension|oral liquid)\b/i.test(value) ||
      /\b\d+(?:\.\d+)?\s*(?:mcg|μg|ug|mg|g|iu|units?)\s*(?:\/|per)\s*\d+(?:\.\d+)?\s*ml\b/i.test(value)) return LIQUID_DOSE_OPTIONS;
  const plusCompound = value.match(/(\d+(?:\.\d+)?)\s*(?:mg)?\s*\+\s*(\d+(?:\.\d+)?)\s*(?:mg)?/i);
  if (plusCompound) return [1, 2, 3, 4].map(multiplier => `${Number(plusCompound[1]) * multiplier}/${Number(plusCompound[2]) * multiplier} mg`);
  const compound = value.match(/(\d+(?:\.\d+)?)\s*(?:mg)?\s*\/\s*(\d+(?:\.\d+)?)\s*(?:mg)?\s*(mcg|μg|ug|mg|g)?/i);
  if (compound) {
    const unit = (compound[3] || 'mg').toLowerCase() === 'μg' ? 'mcg' : (compound[3] || 'mg').toLowerCase();
    return [1, 2, 3, 4].map(multiplier => `${Number(compound[1]) * multiplier}/${Number(compound[2]) * multiplier} ${unit}`);
  }
  const match = value.match(/(\d+(?:\.\d+)?)\s*(mcg|μg|ug|mg|g|iu|units?)/i);
  if (!match) return [];
  const unit = match[2].toLowerCase() === 'μg' ? 'mcg' : match[2].toLowerCase();
  const amounts = unit === 'mg' ? [250, 500, 1000, 1500] : [0.5, 1, 1.5, 2, 2.5, 3].map(multiplier => Number(match[1]) * multiplier);
  return [...new Set(amounts)].sort((a, b) => a - b).map(amount => `${amount} ${unit}`);
};

const formatMedicationDisplayName = (name?: string, strength?: string): string => {
  const base = String(name || '').trim();
  const extra = String(strength || '').trim();
  if (!extra || base.toLowerCase().replace(/\s+/g, '').includes(extra.toLowerCase().replace(/\s+/g, ''))) return base;
  return [base, extra].filter(Boolean).join(' ');
};

export const MedicationModal: React.FC<MedicationModalProps> = ({
  isOpen, onClose, onSuccess, attendanceId, stockItems, canAdd, allergies, onSwitchToConsumable,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedMed, setSelectedMed] = useState<any>(null);
  const [selectedServiceCatalog, setSelectedServiceCatalog] = useState<any>(null);
  const [dosage, setDosage] = useState('');
  const [dosageSearch, setDosageSearch] = useState('');
  const [showDosageOptions, setShowDosageOptions] = useState(false);
  const [frequency, setFrequency] = useState('');
  const [duration, setDuration] = useState('');
  const [route, setRoute] = useState('oral');
  const [instructions, setInstructions] = useState('');
  const [prnIndication, setPrnIndication] = useState('');
  const [prnMaxDosesPerDay, setPrnMaxDosesPerDay] = useState('');
  const [prnMinimumIntervalHours, setPrnMinimumIntervalHours] = useState('');
  const [durationSearch, setDurationSearch] = useState('');
  const [showDurationOptions, setShowDurationOptions] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const hasTriggeredCatalogLoad = useRef(false);
  const debouncedSearch = useDebounced(searchTerm, 150);

  const { addMedication } = useAttendanceStore();
  const { serviceCatalog, getServiceCatalog } = useMedicalServicesStore();
  const { success, error } = useToast();

  // Reset on open
  useEffect(() => {
    if (!isOpen) return;
    setSearchTerm('');
    setSelectedMed(null);
    setSelectedServiceCatalog(null);
    setDosage('');
    setDosageSearch('');
    setShowDosageOptions(false);
    setFrequency('');
    setDuration('');
    setRoute('oral');
    setInstructions('');
    setPrnIndication('');
    setPrnMaxDosesPerDay('');
    setPrnMinimumIntervalHours('');
    setDurationSearch('');
    setShowDurationOptions(false);
    setShowDropdown(false);
    hasTriggeredCatalogLoad.current = false;
    const t = setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Escape to close
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Lazy: fetch the medication service catalog only once the user starts typing
  useEffect(() => {
    if (!isOpen || hasTriggeredCatalogLoad.current) return;
    if (debouncedSearch.trim().length < 2) return;
    hasTriggeredCatalogLoad.current = true;
    getServiceCatalog({ serviceType: 'medication', limit: 5000 }).catch(err => {
      console.error('Failed to load medication service catalog:', err);
    });
  }, [isOpen, debouncedSearch, getServiceCatalog]);

  const medicationServiceCatalogs = useMemo(
    () => serviceCatalog.filter(sc => sc.stockItemId),
    [serviceCatalog],
  );

  const medicationStockItems = useMemo(
    () => stockItems.filter(s => s.isMedication && s.isActive),
    [stockItems],
  );

  const filteredMeds = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return [];
    return medicationStockItems.filter(m =>
      m.name?.toLowerCase().includes(q) ||
      m.drugCode?.toLowerCase().includes(q) ||
      m.strength?.toLowerCase().includes(q)
    ).slice(0, 40);
  }, [medicationStockItems, debouncedSearch]);

  // Only the visible candidates are checked. The catalog is ~66 classes x every pattern, so
  // running it over all ~690 stocked items on each keystroke would be needless work.
  const blockedCandidateIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of filteredMeds) {
      if (isBlocked(findContraindications(allergies, m.name))) ids.add(m.id);
    }
    return ids;
  }, [filteredMeds, allergies]);

  const liquidMedication = useMemo(() => isLiquidMedication(selectedMed), [selectedMed]);
  const dosageSuggestions = useMemo(() => liquidMedication ? LIQUID_DOSE_OPTIONS : getDosageSuggestions(selectedMed?.strength, selectedMed?.name), [liquidMedication, selectedMed?.strength, selectedMed?.name]);
  const filteredDosageSuggestions = useMemo(() => dosageSuggestions.filter(option => option.toLowerCase().includes(dosageSearch.toLowerCase().trim())), [dosageSuggestions, dosageSearch]);

  const selectedClashes: AllergenClash[] = useMemo(
    () => (selectedMed ? findContraindications(allergies, selectedMed.name) : []),
    [selectedMed, allergies],
  );
  const blockingClashes = selectedClashes.filter(c => c.level === 'contraindicated');
  const cautionClashes = selectedClashes.filter(c => c.level === 'caution');

  const handleSelect = (m: any) => {
    setSelectedMed(m);
    setSearchTerm(m.name);
    setShowDropdown(false);
    const svc = medicationServiceCatalogs.find(sc => sc.stockItemId === m.id);
    setSelectedServiceCatalog(svc || null);
    setDosageSearch('');
    setShowDosageOptions(false);
    if (m.strength && !dosage && !isLiquidMedication(m) && !/\d\s*(?:mg)?\s*\/\s*\d/i.test(m.strength)) setDosage(m.strength);
  };

  const clearSelection = () => {
    setSelectedMed(null);
    setSelectedServiceCatalog(null);
    setSearchTerm('');
    setDosage('');
    setFrequency('');
    setDuration('');
    setDurationSearch('');
    setShowDurationOptions(false);
    setRoute('oral');
    setInstructions('');
    setPrnIndication('');
    setPrnMaxDosesPerDay('');
    setPrnMinimumIntervalHours('');
    searchInputRef.current?.focus();
  };

  const handleSubmit = async () => {
    if (!attendanceId) { error('No attendance', 'Please select an attendance first.'); return; }
    if (!selectedMed) { error('No medication', 'Please select a medication.'); return; }
    if (!selectedServiceCatalog) { error('No pricing', 'This medication has no pricing configured.'); return; }
    if (!dosage.trim()) { error('Missing dosage', 'Please enter the dosage.'); return; }
    if (!frequency) { error('Missing frequency', 'Please select a frequency.'); return; }
    if (!duration) { error('Missing days', 'Please select the prescription duration.'); return; }
    if (frequency === 'prn' && !prnIndication.trim()) { error('Missing PRN indication', 'Enter the reason this medicine may be given as needed.'); return; }
    if (isBlocked(selectedClashes)) {
      error('Allergy conflict', 'This drug clashes with an allergy recorded for this patient.');
      return;
    }

    setIsSubmitting(true);
    try {
      await addMedication(attendanceId, {
        stockItemId: selectedMed.id,
        serviceCatalogId: selectedServiceCatalog.id,
        dosage: dosage.trim(),
        frequency,
        duration: duration.trim(),
        route,
        instructions: instructions.trim() || undefined,
        prnIndication: frequency === 'prn' ? prnIndication.trim() : undefined,
        prnMaxDosesPerDay: frequency === 'prn' && prnMaxDosesPerDay ? Number(prnMaxDosesPerDay) : undefined,
        prnMinimumIntervalHours: frequency === 'prn' && prnMinimumIntervalHours ? Number(prnMinimumIntervalHours) : undefined,
      });
      success('Medication prescribed', `${selectedMed.name} has been prescribed.`);
      clearSelection();
      onSuccess();
    } catch (err: any) {
      error('Prescription failed', err.response?.data?.message || err.message || 'Could not prescribe medication');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const hasPricing = !!selectedServiceCatalog;
  const isOutOfStock = !!selectedMed && selectedMed.currentStock === 0;
  const isLowStock = !!selectedMed && selectedMed.currentStock > 0 && selectedMed.currentStock < (selectedMed.reorderLevel || 50);
  const canEdit = !!selectedMed && hasPricing;

  const inputCls = 'w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:ring-1 focus:ring-[var(--icon-green-text)] disabled:opacity-60';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full max-w-2xl rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-main)] px-5 py-4 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[var(--icon-green-bg)] flex items-center justify-center">
              <Pill className="h-4 w-4 text-[var(--icon-green-text)]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Prescribe medication</h2>
              <p className="text-[11px] text-[var(--text-tertiary)] mt-0.5">Select a medication and specify dosage</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--border-color)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4" style={{ scrollbarWidth: 'thin' }}>
          {onSwitchToConsumable && (
            <OrderModeToggle mode="prescription" onChange={() => onSwitchToConsumable()} />
          )}

          {/* Medication search */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
              Medication
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                ref={searchInputRef}
                value={searchTerm}
                onChange={e => {
                  setSearchTerm(e.target.value);
                  setShowDropdown(true);
                  if (selectedMed) setSelectedMed(null);
                }}
                onFocus={() => setShowDropdown(true)}
                placeholder="Search by drug name, code, or strength…"
                className={`${inputCls} pl-9`}
                disabled={!canAdd}
                autoComplete="off"
              />
            </div>

            {showDropdown && debouncedSearch && filteredMeds.length > 0 && (
              <div
                className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] shadow-sm"
                style={{ scrollbarWidth: 'thin' }}
              >
                {filteredMeds.map(m => {
                  const out = m.currentStock === 0;
                  const low = m.currentStock > 0 && m.currentStock < (m.reorderLevel || 50);
                  const noPricing = !medicationServiceCatalogs.some(sc => sc.stockItemId === m.id);
                  const blocked = blockedCandidateIds.has(m.id);
                  const displayName = formatMedicationDisplayName(m.name, m.strength);
                  return (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => handleSelect(m)}
                      className="w-full text-left p-3 hover:bg-[var(--bg-main)] border-b border-[var(--border-color)] last:border-b-0 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--text-primary)] truncate">{displayName}</p>
                          {m.drugCode && (
                            <p className="text-[10px] text-[var(--text-tertiary)] mt-0.5">{m.drugCode}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-0.5 shrink-0">
                          <span
                            className={`text-[11px] font-semibold ${
                              out ? 'text-[var(--icon-red-text)]'
                              : low ? 'text-[var(--icon-yellow-text)]'
                              : 'text-[var(--icon-green-text)]'
                            }`}
                          >
                            {m.currentStock} in stock
                          </span>
                          {blocked && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--icon-red-text)]">
                              <ShieldAlert className="w-3 h-3" /> Allergy conflict
                            </span>
                          )}
                          {noPricing && (
                            <span className="text-[10px] text-[var(--icon-red-text)]">No pricing</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {showDropdown && debouncedSearch && filteredMeds.length === 0 && (
              <div className="mt-1 p-4 text-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                <AlertCircle className="w-6 h-6 text-[var(--text-tertiary)] mx-auto mb-2" />
                <p className="text-xs text-[var(--text-secondary)]">
                  No medications match "{debouncedSearch}".
                </p>
              </div>
            )}
          </div>

          {/* Selected medication summary */}
          {selectedMed && (
            <div
              className={`rounded-lg p-3 border ${
                !hasPricing || blockingClashes.length > 0
                  ? 'border-[var(--icon-red-text)]/30 bg-[var(--icon-red-bg)]'
                  : isOutOfStock
                  ? 'border-[var(--icon-red-text)]/30 bg-[var(--icon-red-bg)]'
                  : isLowStock
                  ? 'border-[var(--icon-yellow-text)]/30 bg-[var(--icon-yellow-bg)]'
                  : 'border-[var(--border-color)] bg-[var(--bg-main)]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {formatMedicationDisplayName(selectedMed.name, selectedMed.strength)}
                  </p>
                  <p className="text-[10px] text-[var(--text-secondary)] mt-0.5">
                    {selectedMed.currentStock} {selectedMed.unitOfMeasure || 'unit(s)'} in stock
                    {selectedMed.drugCode ? ` · ${selectedMed.drugCode}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!isOutOfStock && <CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" />}
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="text-[11px] text-[var(--icon-cyan-text)] hover:underline"
                  >
                    Change
                  </button>
                </div>
              </div>

              {!hasPricing && (
                <p className="mt-2 text-[10px] text-[var(--icon-red-text)]">
                  No pricing configured. Contact an administrator before prescribing.
                </p>
              )}
              {hasPricing && isOutOfStock && (
                <p className="mt-2 text-[10px] text-[var(--icon-red-text)]">
                  Out of stock. Prescription can be recorded but cannot be dispensed until restocked.
                </p>
              )}
              {hasPricing && isLowStock && (
                <p className="mt-2 text-[10px] text-[var(--icon-yellow-text)]">
                  Low stock — only {selectedMed.currentStock} units available.
                </p>
              )}
            </div>
          )}

          {/* Allergy clash: a direct class match blocks, a cross-reactive class only warns */}
          {selectedMed && blockingClashes.length > 0 && (
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--icon-red-text)', background: 'var(--icon-red-bg)' }}>
              <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--icon-red-text)]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                Contraindicated with this patient&apos;s allergies
              </p>
              <ul className="mt-1.5 space-y-1">
                {blockingClashes.map((c, i) => (
                  <li key={`${c.allergen.id}-${c.recordedAs}-${i}`} className="text-[11px] text-[var(--text-primary)]">
                    <span className="font-semibold">{c.allergen.name}</span>
                    <span className="text-[var(--text-secondary)]"> — recorded as “{c.recordedAs}”</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-[var(--text-secondary)]">
                Prescribing this item is blocked. Choose a drug from another class, or correct the
                allergy list on the patient record if this entry is wrong.
              </p>
            </div>
          )}

          {selectedMed && blockingClashes.length === 0 && cautionClashes.length > 0 && (
            <div className="rounded-lg border p-3" style={{ borderColor: 'var(--icon-yellow-text)', background: 'var(--icon-yellow-bg)' }}>
              <p className="text-xs font-bold text-[var(--icon-yellow-text)]">Possible cross-reaction</p>
              <ul className="mt-1.5 space-y-1">
                {cautionClashes.map((c, i) => (
                  <li key={`${c.allergen.id}-${c.recordedAs}-${i}`} className="text-[11px] text-[var(--text-primary)]">
                    <span className="font-semibold">{c.allergen.name}</span>
                    <span className="text-[var(--text-secondary)]"> — can cross-react with “{c.recordedAs}”</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-[var(--text-secondary)]">
                Not a contraindication, so prescribing stays available. Confirm the reaction history before dispensing.
              </p>
            </div>
          )}

          {/* Prescription details */}
          <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold text-[var(--text-primary)]">Prescription details</h3>
                <p className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">Specify how the medicine should be taken. Pharmacy records the quantity during dispensing.</p>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--icon-green-bg)] px-2.5 py-1 text-[10px] font-semibold text-[var(--icon-green-text)]">Clinical order</span>
            </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                Dosage
              </label>
              <div className="relative">
                <input
                  value={dosageSearch || dosage}
                  onChange={e => { setDosageSearch(e.target.value); setDosage(e.target.value); setShowDosageOptions(true); }}
                  onFocus={() => { setDosageSearch(dosage); setShowDosageOptions(true); }}
                  onBlur={() => setTimeout(() => setShowDosageOptions(false), 120)}
                  placeholder={liquidMedication ? 'Search or select dose volume (mL)' : 'Search or enter dosage'}
                  className={inputCls}
                  disabled={!canEdit}
                  autoComplete="off"
                  aria-label="Dosage"
                />
                {showDosageOptions && dosageSuggestions.length > 0 && (
                  <div className="absolute z-30 mt-1 max-h-44 w-full overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] shadow-lg">
                    {filteredDosageSuggestions.map(option => (
                      <button type="button" key={option} onMouseDown={e => e.preventDefault()} onClick={() => { setDosage(option); setDosageSearch(option); setShowDosageOptions(false); }}
                        className={`block w-full px-3 py-2 text-left text-xs transition-colors ${dosage === option ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] font-semibold' : 'text-[var(--text-primary)] hover:bg-[var(--bg-main)]'}`}>
                        {option.toUpperCase()}
                      </button>
                    ))}
                    {filteredDosageSuggestions.length === 0 && <div className="px-3 py-2 text-xs text-[var(--text-tertiary)]">No matching dose. You can enter a custom dose.</div>}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                Frequency
              </label>
              <select
                value={frequency}
                onChange={e => setFrequency(e.target.value)}
                className={inputCls}
                disabled={!canEdit}
              >
                <option value="">Select…</option>
                {FREQUENCIES.map(f => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
            </div>

            {frequency === 'prn' && (
              <div className="sm:col-span-2 lg:col-span-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                  PRN indication <span className="text-red-500">*</span>
                </label>
                <input
                  value={prnIndication}
                  onChange={e => setPrnIndication(e.target.value)}
                  placeholder="e.g. for pain or fever"
                  className={inputCls}
                  disabled={!canEdit}
                  maxLength={240}
                />
                <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Required reason for as-needed administration.</p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">Maximum doses / day</label>
                    <input type="number" min="1" max="24" step="1" value={prnMaxDosesPerDay} onChange={e => setPrnMaxDosesPerDay(e.target.value)} placeholder="Optional" className={inputCls} disabled={!canEdit} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">Minimum interval (hours)</label>
                    <input type="number" min="1" max="24" step="1" value={prnMinimumIntervalHours} onChange={e => setPrnMinimumIntervalHours(e.target.value)} placeholder="Optional" className={inputCls} disabled={!canEdit} />
                  </div>
                </div>
              </div>
            )}
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                Days
              </label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none" />
                <input
                  value={durationSearch}
                  onChange={e => {
                    setDurationSearch(e.target.value);
                    setDuration('');
                    setShowDurationOptions(true);
                  }}
                  onFocus={() => setShowDurationOptions(true)}
                  placeholder="Search days…"
                  className={`${inputCls} pl-9`}
                  disabled={!canEdit}
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={showDurationOptions}
                  aria-controls="prescription-duration-options"
                  aria-autocomplete="list"
                />
                {showDurationOptions && canEdit && (
                  <div
                    id="prescription-duration-options"
                    role="listbox"
                    className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] shadow-lg"
                    style={{ scrollbarWidth: 'thin' }}
                  >
                    {DURATION_OPTIONS.filter(option =>
                      !durationSearch.trim() ||
                      option.label.toLowerCase().includes(durationSearch.trim().toLowerCase()) ||
                      String(option.days).includes(durationSearch.trim())
                    ).map(option => (
                      <button
                        type="button"
                        role="option"
                        aria-selected={duration === option.value}
                        key={option.value}
                        onClick={() => {
                          setDuration(option.value);
                          setDurationSearch(option.label);
                          setShowDurationOptions(false);
                        }}
                        className="w-full px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-main)] border-b border-[var(--border-color)] last:border-b-0"
                      >
                        {option.label}
                      </button>
                    ))}
                    {DURATION_OPTIONS.filter(option =>
                      !durationSearch.trim() ||
                      option.label.toLowerCase().includes(durationSearch.trim().toLowerCase()) ||
                      String(option.days).includes(durationSearch.trim())
                    ).length === 0 && (
                      <p className="px-3 py-2 text-xs text-[var(--text-secondary)]">No matching durations</p>
                    )}
                  </div>
                )}
              </div>
              <p className="mt-1 text-[10px] text-[var(--text-tertiary)]">Search or choose 1–30, 60 or 90 days.</p>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                Route
              </label>
              <select
                value={route}
                onChange={e => setRoute(e.target.value)}
                className={inputCls}
                disabled={!canEdit}
              >
                <option value="oral">Oral</option>
                <option value="intravenous">Intravenous (IV)</option>
                <option value="intramuscular">Intramuscular (IM)</option>
                <option value="subcutaneous">Subcutaneous (SC)</option>
                <option value="topical">Topical</option>
                <option value="inhalation">Inhalation</option>
                <option value="rectal">Rectal</option>
                <option value="sublingual">Sublingual</option>
                <option value="nasal">Nasal</option>
                <option value="ophthalmic">Ophthalmic (eye)</option>
                <option value="otic">Otic (ear)</option>
                <option value="vaginal">Vaginal</option>
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1.5">
                Instructions <span className="normal-case font-normal">(optional)</span>
              </label>
              <input
                value={instructions}
                onChange={e => setInstructions(e.target.value)}
                placeholder="Additional directions for the patient"
                className={inputCls}
                disabled={!canEdit}
                autoComplete="off"
              />
            </div>
          </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-[var(--border-color)] bg-[var(--bg-main)] px-5 py-4 flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-card)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canEdit || !dosage.trim() || !frequency || !duration || isSubmitting || blockingClashes.length > 0}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--icon-green-text)] text-[var(--icon-green-on-text)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2"
          >
            {isSubmitting
              ? <><div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> Prescribing…</>
              : blockingClashes.length > 0
              ? <>Blocked by allergy</>
              : <>Prescribe medication</>}
          </button>
        </div>
      </div>
    </div>
  );
};