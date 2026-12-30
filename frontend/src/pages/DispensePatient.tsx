import { useSmartBack } from '../utils/useSmartBack';
// src/pages/DispensePatient.tsx - REDESIGNED v3 (two-column card grid)
import { useLiveRefresh } from '../api/realtime';
import { confirmDialog } from '../context/ConfirmDialog';
import { formatPrescriptionDisplay } from '../utils/prescriptionDisplay';
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useStockStore } from '../store/stockStore';
import { useAuthStore } from '../store/authStore';
import { useDepartmentStore } from '../store/departmentStore';
import { useToast } from '../store/toastStore';
import { useHospitalStore } from '../store/hospitalStore';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { QueuedVisits, type QueuedVisit } from '../components/worklist/QueuedVisits';
import { WorklistViewControls } from '../components/worklist/WorklistViewControls';
import { useWorklistStore } from '../store/worklistStore';
import { AllergyBanner } from '../components/patients/AllergyBanner';
import { PatientVisitHeader } from '../components/ui/PatientVisitHeader';
import { PatientAvatar } from '../components/patients/PatientAvatar';
import { ConsumableModal } from '../components/medical-entries/modals/ConsumableModal';
import { MedicationModal } from '../components/medical-entries/modals/MedicationModal';
import { ConsumableUsesPanel } from '../components/medical-entries/ConsumableUsesPanel';
import { deleteEncounterConsumableUse, dispenseCounterItem, getCounterStockAvailability, getEncounterConsumableUses, getPharmacyWorklist, startMedicationDispensing, updateMedicationStatus, removeMedicationFromEncounter } from '../api';
import { generatePDF, openPrintWindow } from '../utils/pdfGenerator';
import { PrintFormatToggle, getPrintFormat } from '../components/PrintFormatToggle';
import { getPatientName } from '../utils/patient';
import { pickVisit } from '../utils/visitSelection';
import {
  Pill, CheckCircle, Package, Printer, RefreshCw,
  AlertCircle, User, X, FileText, Zap, History,
  Clock, MessageSquare, Pencil, Trash2, Plus,
} from 'lucide-react';
import SendDocumentModal from '../components/SendDocumentModal';
import {
  Badge, Button, Card, PageHeader, StatCard, cn,
  humanStatus, statusTone, INPUT,
  type BadgeTone,
} from '../components/ui';

/** A visit is "the one to open" when it still owes the pharmacy a prescription to dispense. */
const hasPrescribedWork = (visit: any): boolean =>
  (visit?.Medication || []).some((med: any) => med?.status === 'prescribed');

/** Safely coerce any value to a finite number. */
const toNum = (v: any, fallback = 0): number => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
};

const formatDate = (d?: string | Date | null) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
};

const getPayerSellingPrice = (medication: any, paymentMode?: string): number => {
  const pricing = medication?.ServiceCatalog?.pricing?.[0];
  if (!pricing) return 0;
  const field = paymentMode === 'nhis' && medication?.ServiceCatalog?.isNHISCovered === true ? 'nhisPrice' : 'cashPrice';
  return toNum(pricing[field]);
};

const formatTime = (d?: string | Date | null) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

// ── Status badge ──────────────────────────────────────────────────────────────
// 'prescribed' and 'administered' have no entry in Badge's STATUS_TONES, so this
// page keeps a small local tone map for them; everything else (dispensed,
// cancelled, pending, admitted, completed…) goes through statusTone().
const LOCAL_STATUS_TONES: Record<string, BadgeTone> = {
  prescribed: 'purple',
  administered: 'cyan',
};
const StatusBadge: React.FC<{ status: string }> = ({ status }) => (
  <Badge tone={LOCAL_STATUS_TONES[status] ?? statusTone(status)} dot size="sm">
    {humanStatus(status)}
  </Badge>
);

// ── Column label + value primitives ──────────────────────────────────────────
const Col: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({
  label, children, className = '',
}) => (
  <div className={`min-w-0 ${className}`}>
    <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] leading-tight mb-0.5">
      {label}
    </p>
    <div className="leading-tight">{children}</div>
  </div>
);

// ── Dispense modal ────────────────────────────────────────────────────────────
const DispenseModal: React.FC<{
  medication: any; stockItem: any; paymentMode?: string;
  onConfirm: (qty: number) => void; onClose: () => void; isProcessing: boolean;
}> = ({ medication, stockItem, paymentMode, onConfirm, onClose, isProcessing }) => {
  const [quantity, setQuantity] = useState<number | ''>('');
  const max = Math.max(0, toNum(stockItem?.dispenseAvailable, 0));
  const unitPrice = toNum(medication.dispensedUnitPrice, getPayerSellingPrice(medication, paymentMode));

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-sm border border-[var(--border-color)] overflow-hidden" style={{ boxShadow: 'var(--shadow-md)' }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--icon-green-bg)] flex items-center justify-center">
              <Package className="w-3.5 h-3.5 text-[var(--icon-green-text)]" />
            </div>
            <p className="text-sm font-bold text-[var(--text-primary)]">Confirm Dispense</p>
          </div>
          <Button variant="ghost" iconOnly icon={X} aria-label="Close" onClick={onClose} />
        </div>

        <div className="p-5 space-y-4">
          <div className="px-3 py-2.5 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)]">
            <p className="text-xs font-bold text-[var(--text-primary)]">{medication.name}</p>
            <p className="text-[11px] text-[var(--text-tertiary)] mt-0.5">
              {formatPrescriptionDisplay(medication.dosage, medication.frequency, medication.duration) || 'As directed'}
            </p>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-2">Quantity</p>
            <div className="flex items-center gap-3">
              <button onClick={() => setQuantity(q => Math.max(1, (Number(q) || 1) - 1))}
                className="w-8 h-8 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all text-sm font-bold">
                −
              </button>
              <input type="number" value={quantity} min={1} max={max}
                onChange={e => {
                  const raw = e.target.value;
                  if (!raw) { setQuantity(''); return; }
                  const parsed = Number.parseInt(raw, 10);
                  if (Number.isFinite(parsed)) setQuantity(Math.min(Math.max(1, parsed), max));
                }}
                className={cn(INPUT, 'w-20 text-center font-bold')} />
              <button onClick={() => setQuantity(q => Math.min(max, (Number(q) || 0) + 1))}
                className="w-8 h-8 rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all text-sm font-bold">
                +
              </button>
              <span className="text-[11px] text-[var(--text-tertiary)]">of {max} available</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="px-3 py-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)]">
              <p className="text-[10px] text-[var(--text-tertiary)]">Unit selling price</p>
              <p className="text-sm font-bold text-[var(--text-primary)]">GHS {unitPrice.toFixed(2)}</p>
            </div>
            <div className="px-3 py-2 rounded-lg bg-[var(--icon-green-bg)] border border-[var(--border-color)]">
              <p className="text-[10px] text-[var(--icon-green-text)]">Total</p>
              <p className="text-sm font-bold text-[var(--icon-green-text)]">GHS {(unitPrice * (Number(quantity) || 0)).toFixed(2)}</p>
            </div>
          </div>

          {medication.instructions && (
            <p className="text-[11px] text-[var(--text-secondary)] px-3 py-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)]">
              <span className="font-semibold text-[var(--text-primary)]">Note: </span>{medication.instructions}
            </p>
          )}

          <div className="flex gap-2 pt-1">
            <Button variant="secondary" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="soft" accent="green" className="flex-1"
              icon={CheckCircle} loading={isProcessing} disabled={max < 1 || quantity === '' || quantity < 1 || quantity > max}
              onClick={() => onConfirm(Number(quantity))}
            >
              Dispense
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Dispensed medication correction modal ────────────────────────────────────
const DispensedCorrectionModal: React.FC<{
  medication: any;
  mode: 'edit' | 'delete';
  isProcessing: boolean;
  onClose: () => void;
  onConfirm: (payload: { quantity: number; returnConfirmed: boolean; returnReason: string }) => void;
}> = ({ medication, mode, isProcessing, onClose, onConfirm }) => {
  const originalQuantity = toNum(medication.dispensedQuantity, toNum(medication.quantity, 1));
  const [quantity, setQuantity] = useState<number>(originalQuantity);
  const [returnConfirmed, setReturnConfirmed] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const isReturning = mode === 'delete' || quantity < originalQuantity;
  const canSubmit = mode === 'delete'
    ? returnConfirmed && Boolean(returnReason.trim())
    : Number.isSafeInteger(quantity) && quantity > 0 && quantity !== originalQuantity &&
      (!isReturning || (returnConfirmed && Boolean(returnReason.trim())));

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-main)] px-5 py-4">
          <div>
            <p className="text-sm font-bold text-[var(--text-primary)]">
              {mode === 'delete' ? 'Return and remove medication' : 'Edit dispensed quantity'}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{medication.name}</p>
          </div>
          <Button variant="ghost" iconOnly icon={X} aria-label="Close" onClick={onClose} />
        </div>
        <div className="space-y-4 p-5">
          {mode === 'edit' ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">Actual quantity dispensed</label>
              <input
                type="number"
                min={1}
                step={1}
                value={quantity}
                onChange={event => setQuantity(Number.parseInt(event.target.value, 10) || 0)}
                className={cn(INPUT, 'w-full text-sm font-semibold')}
              />
              <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Currently recorded: {originalQuantity} {medication.StockItem?.unitOfMeasure || 'unit(s)'}. Increasing the quantity will issue additional stock.</p>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--icon-red-text)]/20 bg-[var(--bg-main)] p-3">
              <p className="text-sm font-semibold text-[var(--text-primary)]">This will remove the dispensed prescription.</p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">The full recorded quantity ({originalQuantity}) will be returned to its original stock location, provided its batch is still active and unexpired.</p>
            </div>
          )}

          {isReturning && (
            <div className="space-y-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] p-3">
              <label className="flex items-start gap-2.5 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={returnConfirmed}
                  onChange={event => setReturnConfirmed(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[var(--border-color)]"
                />
                <span>I confirm the medicine has physically been returned, is unopened and is safe to restore to usable stock.</span>
              </label>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Reason for return / correction</label>
                <textarea
                  rows={2}
                  value={returnReason}
                  onChange={event => setReturnReason(event.target.value)}
                  placeholder="Enter the reason for this stock correction"
                  className={cn(INPUT, 'w-full resize-y text-xs')}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} disabled={isProcessing}>Cancel</Button>
            <Button
              variant="soft"
              accent={mode === 'delete' ? 'red' : 'green'}
              icon={mode === 'delete' ? Trash2 : CheckCircle}
              loading={isProcessing}
              disabled={!canSubmit}
              onClick={() => onConfirm({ quantity, returnConfirmed, returnReason: returnReason.trim() })}
            >
              {mode === 'delete' ? 'Return and delete' : 'Save quantity'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ═════════════════════════════════════════════════════════════════════════════
export default function DispensePatient() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { success, error: toastError } = useToast();
  const { hospital } = useHospitalStore();
  const worklistView = useWorklistStore((s) => s.view);
  const worklistDateFrom = useWorklistStore((s) => s.dateFrom);
  const worklistDateTo = useWorklistStore((s) => s.dateTo);

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [selectedAttendanceId, setSelectedAttendanceId] = useState('');
  const [dispensingId, setDispensingId] = useState<string | null>(null);
  const [correctionModal, setCorrectionModal] = useState<{ medication: any; mode: 'edit' | 'delete' } | null>(null);
  const [correctingMedicationId, setCorrectingMedicationId] = useState<string | null>(null);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [showSendRx, setShowSendRx] = useState(false);
  const [isAddMedicationOpen, setIsAddMedicationOpen] = useState(false);
  const [replacementTarget, setReplacementTarget] = useState<any | null>(null);
  const [isConsumableModalOpen, setIsConsumableModalOpen] = useState(false);
  const [medicationSectionTab, setMedicationSectionTab] = useState<'medications' | 'consumables'>('medications');
  const [editingConsumable, setEditingConsumable] = useState<any | null>(null);
  const [consumableUses, setConsumableUses] = useState<any[]>([]);
  const [dispenseModal, setDispenseModal] = useState<{ isOpen: boolean; medication: any; stockItem: any }>({
    isOpen: false, medication: null, stockItem: null,
  });

  const { getAttendances, dispenseMedication, getAttendance, refreshAttendance, calculateBill } = useAttendanceStore();
  const { patients: register, loadPatients, fetchPatient } = usePatientStore();
  const { stockItems, getStockItems } = useStockStore();
  const { user } = useAuthStore();
  const { departments, getDepartments } = useDepartmentStore();
  const isDepartmentSelectingAdmin = ['admin', 'super_admin'].includes(String(user?.role || '').toLowerCase());
  // Start with the signed-in user's assigned department for every role. Admins may
  // choose another issuing department, but must not lose their own assignment while
  // the department list is loading.
  const [selectedIssuingDepartmentId, setSelectedIssuingDepartmentId] = useState<string>(user?.departmentId || '');

  useEffect(() => {
    if (!isDepartmentSelectingAdmin) {
      setSelectedIssuingDepartmentId(user?.departmentId || '');
      return;
    }
    void getDepartments({ isActive: true }).catch(() => undefined);
  }, [isDepartmentSelectingAdmin, user?.departmentId, getDepartments]);

  useEffect(() => {
    if (!isDepartmentSelectingAdmin || !departments.length) return;
    if (selectedIssuingDepartmentId && departments.some((department: any) => department.id === selectedIssuingDepartmentId)) return;
    // Preserve the user's assigned department when it is present in the active
    // department list. Only use Pharmacy (then the first active department) when
    // the account has no valid department assignment.
    const assignedDepartment = departments.find((department: any) => department.id === user?.departmentId);
    const pharmacy = departments.find((department: any) => String(department.name || '').trim().toLowerCase() === 'pharmacy');
    setSelectedIssuingDepartmentId(assignedDepartment?.id || pharmacy?.id || departments[0].id);
  }, [isDepartmentSelectingAdmin, departments, selectedIssuingDepartmentId, user?.departmentId]);

  const [patient, setPatient] = useState<any>(null);
  const [attendance, setAttendance] = useState<any>(null);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [allAttendances, setAllAttendances] = useState<any[]>([]);
  const [queueRows, setQueueRows] = useState<QueuedVisit[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  // Direct entry has no patient yet, and a pharmacist cannot search the patient
  // directory, so the screen offers the same queue the dispensing list shows.
  const loadQueue = async () => {
    setQueueLoading(true);
    try {
      const response: any = await getPharmacyWorklist({ view: worklistView, dateFrom: worklistDateFrom || undefined, dateTo: worklistDateTo || undefined });
      // Unwrap the standard API envelope and the worklist object's row array.
      // Also accept direct/intercepted response shapes for transport compatibility.
      const payload = response?.data?.data ?? response?.data ?? response;
      const rows: any[] = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
          ? payload
          : [];
      setQueueRows(rows.map((row) => {
        const firstMed = Array.isArray(row.medications) && row.medications[0]
          ? row.medications[0].name
          : null;
        return {
          attendanceId: row.attendanceId,
          patientId: row.patientId,
          name: getPatientName(row),
          imageUrl: row.patient?.imageUrl,
          folderNumber: row.patient?.folderNumber,
          age: row.patient?.age,
          gender: row.patient?.gender,
          attendanceNumber: row.attendanceNumber,
          visitDate: row.attendanceDateTime,
          detail: [
            worklistView === 'in_progress' ? `${row.inProgressCount ?? 0} in progress` : worklistView === 'completed' ? `${row.dispensedCount ?? 0} dispensed` : `${row.prescribedCount ?? 0} to dispense`,
            row.prescriptionCount ? `${row.prescriptionCount} prescribed` : null,
            firstMed,
          ].filter(Boolean).join(' · '),
          priority: row.priority,
          waitMinutes: row.waitTime,
        };
      }));
    } catch {
      setQueueRows([]);
    } finally {
      setQueueLoading(false);
    }
  };

  useEffect(() => {
    if (!id && !(location.state as any)?.patient) void loadQueue();
  }, [worklistView, worklistDateFrom, worklistDateTo, id]);

  const openQueuedVisit = (row: QueuedVisit) => {
    navigate(row.patientId ? `/dashboard/dispense/${row.patientId}` : '/dashboard/dispense', {
      state: {
        patient: {
          id: row.patientId || undefined,
          name: row.name,
          imageUrl: row.imageUrl,
          folderNumber: row.folderNumber,
          age: row.age,
          gender: row.gender,
          isCounter: !row.patientId,
        },
        attendanceId: row.attendanceId,
        counterTicketId: !row.patientId ? row.attendanceId : undefined,
      },
    });
  };

  const loadData = async () => {
    setRefreshing(true);
    try {
      // The standalone dispensing queue is refreshed by its task-view effect.
      // The route names the patient, so ask for that patient's record and that
      // patient's visits. This screen used to download the whole patient register and
      // every live visit in the hospital before it could show one prescription list.
      // Pharmacy stock is awaited with the rest: the availability badges on every
      // prescription row read from it, so painting the list first would advertise stock
      // that has not been checked yet. The formulary walks in ~500-row pages, so this is cheap.
      // Its failure is reported separately: a stock outage must not hide the prescriptions.
      const stockItemsPromise = getStockItems().catch((err: any) => {
        toastError('Stock Not Loaded', err?.message || 'Could not load pharmacy stock');
      });
      // The patient picker searches the register in the browser, so it still arrives —
      // after the prescription list, not before it.
      void loadPatients().catch(() => undefined);
      let foundPatient: any = (location.state as any)?.patient || null;
      if (!foundPatient && id) foundPatient = await fetchPatient(id).catch(() => null);
      // A row-click summary carries only the name and folder number; the banner also needs
      // the date of birth and contact, so the full record is fetched when it is missing.
      if (foundPatient?.id && !foundPatient.dateOfBirth) {
        foundPatient = (await fetchPatient(foundPatient.id).catch(() => null)) || foundPatient;
      }
      const patientAtts = foundPatient?.id
        ? await getAttendances({ patientId: foundPatient.id })
        : await getAttendances({ live: true, limit: 500 });
      await stockItemsPromise;
      if (!foundPatient) setAllAttendances(patientAtts);
      if (foundPatient) {
        setPatient(foundPatient);
        setSelectedPatientId(foundPatient.id || '');
        setAllAttendances(patientAtts);
        const initId = (location.state as any)?.attendanceId;
        const pick = initId
          ? (patientAtts.find((a: any) => a.id === initId) || await getAttendance(initId).catch(() => null))
          : pickVisit(patientAtts, hasPrescribedWork);
        if (pick) {
          setSelectedAttendanceId(pick.id);
          setAttendance(pick);
          setPrescriptions((pick.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
          if (!patientAtts.some((row: any) => row.id === pick.id)) setAllAttendances([pick, ...patientAtts]);
        }
      }
    } catch (err: any) {
      toastError('Load failed', err.message);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { loadData(); }, [id, location.key, location.state?.attendanceId]);

  useEffect(() => {
    if (!selectedAttendanceId) {
      setConsumableUses([]);
      return;
    }
    let active = true;
    getEncounterConsumableUses(selectedAttendanceId)
      .then(response => {
        const data = response?.data;
        const uses = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
        if (active) setConsumableUses(uses);
      })
      .catch((err: any) => {
        if (active) toastError('Consumable history unavailable', err?.response?.data?.message || err.message);
      });
    return () => { active = false; };
  }, [selectedAttendanceId]);

  useLiveRefresh(['encounters'], async () => {
    if (!selectedAttendanceId || dispensingId || dispenseModal.isOpen) return;
    const fresh: any = await refreshAttendance(selectedAttendanceId);
    if (!fresh || !Array.isArray(fresh.Medication)) return;
    setAttendance((prev: any) => (prev && prev.id === fresh.id ? { ...prev, ...fresh } : prev));
    setPrescriptions(fresh.Medication.filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
  });

  const handleAttendanceChange = (attId: string) => {
    const att = allAttendances.find(a => a.id === attId);
    if (att) {
      setSelectedAttendanceId(attId);
      setAttendance(att);
      setPrescriptions((att.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
    }
  };

  const getStockFor = (med: any) => stockItems.find(s => s.id === med.stockItemId);

  // Admins choose the issuing department; all other staff use their assigned department.
  // Availability is always read from that department's ledger, never hospital aggregate.
  const getIssuingDepartmentId = () => isDepartmentSelectingAdmin ? selectedIssuingDepartmentId : user?.departmentId;
  const getDepartmentAvailable = (stock: any) => {
    const departmentId = getIssuingDepartmentId();
    if (!departmentId || !Array.isArray(stock?.stockBalances)) return 0;
    const balance = stock.stockBalances.find(
      (entry: any) => entry.departmentId === departmentId && !entry.wardId,
    );
    return Math.max(0, Number(balance?.quantity) || 0);
  };

  const handleDispenseClick = async (med: any) => {
    const stock = getStockFor(med);
    const isCounterTicket = Boolean((location.state as any)?.counterTicketId) || attendance?.attendanceType === 'walk_in';

    // Counter walk-ins use the counter's own stock-allocation check and dispense
    // endpoint. They do not use the signed-in user's department selector.
    if (isCounterTicket) {
      try {
        const response = await getCounterStockAvailability([med.stockItemId], med.id, attendance?.id || selectedAttendanceId);
        const result = response?.data ?? response;
        const counterStock = result?.items?.[med.stockItemId];
        const available = Math.max(0, Number(counterStock?.available) || 0);
        if (!stock) {
          toastError('Medication stock record missing', `${med.name} is not linked to an active stock item. Check the prescription's stock item mapping.`);
          return;
        }
        if (available < 1) {
          const reason = counterStock?.limitedBy === 'reserved lines'
            ? 'The available Pharmacy stock is reserved for other pending prescriptions.'
            : `Pharmacy has no usable balance for this medicine (${counterStock?.limitedBy || 'stock unavailable'}).`;
          toastError('No Pharmacy stock available', `${med.name}: ${reason} Check the Pharmacy department balance and active batches.`);
          return;
        }
        setDispenseModal({
          isOpen: true,
          medication: med,
          stockItem: { ...stock, dispenseAvailable: available },
        });
      } catch (err: any) {
        toastError('Stock check failed', err.response?.data?.message || err.message || 'Could not check Pharmacy stock.');
      }
      return;
    }

    const issuingDepartmentId = getIssuingDepartmentId();
    if (!issuingDepartmentId) {
      toastError('Issuing department required', isDepartmentSelectingAdmin ? 'Select the department that will issue this medicine.' : 'Your account has no assigned department. Ask an administrator to assign one.');
      return;
    }
    const available = getDepartmentAvailable(stock);
    if (!stock || available < 1) {
      toastError('No pharmacy stock', `${med.name} has no stock balance in your assigned issuing department. Check the stock allocation before dispensing.`);
      return;
    }
    try {
      if (!med.dispensingStartedAt) {
        await startMedicationDispensing(attendance?.id || selectedAttendanceId, med.id);
        med = { ...med, dispensingStartedAt: new Date().toISOString() };
        setPrescriptions((items) => items.map((item) => item.id === med.id ? med : item));
        void loadQueue();
      }
      setDispenseModal({ isOpen: true, medication: med, stockItem: { ...stock, dispenseAvailable: available } });
    } catch (err: any) {
      toastError('Could not start dispensing', err.response?.data?.message || err.message || 'Refresh the queue and try again.');
    }
  };

  const handleConfirmDispense = async (quantity: number) => {
    const { medication, stockItem } = dispenseModal;
    const attendanceId = attendance?.id;
    if (!attendanceId || !medication) return;
    setDispensingId(medication.id);
    try {
      const isCounterTicket = Boolean((location.state as any)?.counterTicketId) || attendance?.attendanceType === 'walk_in';
      if (isCounterTicket) {
        await dispenseCounterItem((location.state as any)?.counterTicketId || attendanceId, medication.id, quantity);
      } else {
        await dispenseMedication(attendanceId, medication.id, {
          quantity,
          batchNumber: stockItem?.batchNumber || undefined,
          expiryDate: stockItem?.expiryDate ? new Date(stockItem.expiryDate).toISOString() : undefined,
          issuingDepartmentId: getIssuingDepartmentId(),
        });
      }
    } catch (err: any) {
      toastError('Dispense failed', err.response?.data?.message || err.message);
      setDispensingId(null);
      setDispenseModal({ isOpen: false, medication: null, stockItem: null });
      return;
    }

    // The dispensing transaction has succeeded. A later refresh failure must not tell
    // staff the medicine was not dispensed or encourage them to retry and double-handle it.
    success(medication.name, `${quantity} unit(s) dispensed`);
    setDispenseModal({ isOpen: false, medication: null, stockItem: null });
    try {
      // Refresh the stock quantities and this bill, then reload only the visit that
      // changed. Walking every live visit here used to cost ~50 requests per dispense.
      await Promise.all([getStockItems(), ...((Boolean((location.state as any)?.counterTicketId) || attendance?.attendanceType === 'walk_in') ? [] : [calculateBill(attendanceId)])]);
      const refreshedAttendance = await getAttendance(attendanceId);
      if (refreshedAttendance?.id === attendanceId) {
        setAttendance(refreshedAttendance);
        setPrescriptions((refreshedAttendance?.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
        setAllAttendances(list => list.map(a => (a.id === attendanceId ? refreshedAttendance : a)));
      }
    } catch (err: any) {
      toastError('Dispensing saved; refresh needed', 'The medicine was dispensed, but the screen could not refresh all updated details. Refresh the page before making further dispensing decisions.');
    } finally {
      setDispensingId(null);
    }
  };

  const handleConfirmDispensedCorrection = async (payload: { quantity: number; returnConfirmed: boolean; returnReason: string }) => {
    if (!correctionModal || !attendance?.id) return;
    const { medication, mode } = correctionModal;
    setCorrectingMedicationId(medication.id);
    try {
      if (mode === 'delete') {
        await removeMedicationFromEncounter(attendance.id, medication.id, {
          returnConfirmed: payload.returnConfirmed,
          returnReason: payload.returnReason,
        });
        success('Medication removed', 'The returned stock has been restored and the stock correction recorded.');
      } else {
        const response = await updateMedicationStatus(attendance.id, medication.id, {
          quantity: payload.quantity,
          returnConfirmed: payload.returnConfirmed,
          returnReason: payload.returnReason,
        });
        const adjustment = response?.data?.financialAdjustment;
        if (Number(adjustment?.refundAmount) > 0) {
          success(
            'Quantity updated',
            `GHS ${Number(adjustment.refundAmount).toFixed(2)} refund recorded against the original payment. Accounts should complete the payout using the original payment method.`,
          );
        } else if (Number(adjustment?.amountAdded) > 0) {
          success(
            'Quantity updated',
            `GHS ${Number(adjustment.amountAdded).toFixed(2)} added to the medication charge and the patient's outstanding balance recalculated.`,
          );
        } else {
          success('Quantity updated', 'The stock and dispensing records have been adjusted.');
        }
      }
      setCorrectionModal(null);
      await Promise.all([getStockItems(), calculateBill(attendance.id)]);
      const refreshedAttendance = await getAttendance(attendance.id);
      if (refreshedAttendance?.id === attendance.id) {
        setAttendance(refreshedAttendance);
        setPrescriptions((refreshedAttendance.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
        setAllAttendances(list => list.map(a => a.id === attendance.id ? refreshedAttendance : a));
      }
    } catch (err: any) {
      toastError(
        mode === 'delete' ? 'Could not remove dispensed medication' : 'Could not update dispensed quantity',
        err?.response?.data?.message || err.message || 'Refresh the visit and try again.',
      );
    } finally {
      setCorrectingMedicationId(null);
    }
  };

  const handleRemovePendingMedication = async (medication: any) => {
    if (!attendance?.id) return;
    const confirmed = await confirmDialog({
      title: 'Remove unavailable prescription',
      message: `Remove ${medication.name} from this visit? Use this only after the substitute medicine has been added and confirmed.`,
      confirmText: 'Remove prescription',
    });
    if (!confirmed) return;
    try {
      await removeMedicationFromEncounter(attendance.id, medication.id);
      const refreshed = await getAttendance(attendance.id);
      if (refreshed?.id === attendance.id) {
        setAttendance(refreshed);
        setPrescriptions((refreshed.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
        setAllAttendances((items) => items.map((item) => item.id === attendance.id ? refreshed : item));
      }
      success('Prescription removed', `${medication.name} was removed from the pending dispensing list.`);
    } catch (err: any) {
      toastError('Could not remove prescription', err?.response?.data?.message || err.message || 'Refresh the visit and try again.');
    }
  };

  const handlePrint = async (med?: any) => {
    if (!attendance?.id || !patient) { toastError('Error', 'Missing required info'); return; }
    const meds = med ? [med] : prescriptions.filter(m => m.status === 'prescribed');
    if (!meds.length) { toastError('Nothing to print', 'No prescribed medications'); return; }
    setPrintingId(med?.id || 'all');
    try {
      const html = generatePDF(getPrintFormat('prescription') === 'slip' ? 'thermalPrescription' : 'combinedPrescription', {
        medications: meds.map((m: any) => ({
          name: m.name,
          dosage: m.dosage || 'As directed',
          frequency: m.frequency,
          duration: m.duration,
          quantity: toNum(m.quantity, 1),
          route: m.route || 'oral',
          instructions: m.instructions,
          prescribedAt: m.prescribedAt || new Date().toISOString(),
        })),
        patient: { ...patient, fullName: getPatientName(patient) },
        attendance,
        prescriberName: user?.fullName || 'Unknown',
      }, hospital);
      openPrintWindow(html, `Rx_${patient.folderNumber}`);
      success('Print ready', 'Prescription opened');
    } catch { toastError('Print failed', 'Could not generate prescription'); }
    finally { setPrintingId(null); }
  };

  // Ordinary patient dispensing remains pharmacist/admin-only. Records and accounts may
  // use this page only when it was opened from a counter ticket, matching /api/counter.
  const isCounterTicket = Boolean((location.state as any)?.counterTicketId) || attendance?.attendanceType === 'walk_in';
  const role = String(user?.role || '').toLowerCase();
  const isPharmacyOperator = ['admin', 'super_admin', 'pharmacist'].includes(role) ||
    (isCounterTicket && ['records', 'accounts'].includes(role));
  const canDispense = isPharmacyOperator && attendance && ['pending', 'admitted'].includes(attendance.status);
  const canCorrectDispensed = !!canDispense && ['admin', 'super_admin', 'pharmacist'].includes(role);
  const refreshConsumableUses = async () => {
    if (!selectedAttendanceId) return;
    const response = await getEncounterConsumableUses(selectedAttendanceId);
    const data = response?.data;
    setConsumableUses(Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : []);
  };
  const afterConsumableChange = async () => {
    setIsConsumableModalOpen(false);
    setEditingConsumable(null);
    await Promise.all([refreshConsumableUses(), getStockItems()]);
  };
  const handleDeleteConsumable = async (use: any) => {
    if (!(await confirmDialog({ title: 'Delete consumable use', message: `Delete ${use.StockItem?.name || 'this consumable use'}? Stock will be restored.`, confirmText: 'Delete' }))) return;
    try {
      await deleteEncounterConsumableUse(selectedAttendanceId, use.id);
      success('Consumable use deleted', 'The stock was restored.');
      await Promise.all([refreshConsumableUses(), getStockItems()]);
    } catch (err: any) {
      toastError('Could not delete consumable use', err?.response?.data?.message || err.message);
    }
  };
  const prescribedMeds = prescriptions;
  const pendingDispenseCount = prescribedMeds.filter(m => m.status === 'prescribed').length;
  const dispensedHistory = useMemo(() => (attendance?.Medication || [])
    .filter((m: any) => m.status === 'dispensed')
    .sort((a: any, b: any) =>
      new Date(b.dispensedAt || 0).getTime() - new Date(a.dispensedAt || 0).getTime()),
    [attendance]);

  const dispensedTotal = useMemo(
    () => dispensedHistory.reduce(
      (sum: number, m: any) => sum + toNum(m.dispensedUnitPrice, getPayerSellingPrice(m, attendance?.paymentMode)) * toNum(m.dispensedQuantity, toNum(m.quantity, 1)),
      0
    ),
    [dispensedHistory, attendance?.paymentMode]
  );

  const paymentLabel = attendance?.paymentMode === 'nhis' ? 'NHIS'
    : attendance?.paymentMode === 'private_insurance' ? 'Private Ins.' : 'Cash';
  const defaultHandleBack = useSmartBack('/dashboard/pharmacy');
  const returnTo = typeof (location.state as any)?.returnTo === 'string' && (location.state as any).returnTo.startsWith('/dashboard/')
    ? (location.state as any).returnTo
    : null;
  const handleBack = () => returnTo ? navigate(returnTo) : defaultHandleBack();

  if (isLoading) return (
    <div className="space-y-4 p-3 sm:space-y-5 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader title="Dispense Medications" icon={Pill} accent="green" onBack={handleBack} />
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[var(--icon-green-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-[var(--text-secondary)]">Loading patient data…</p>
        </div>
      </div>
    </div>
  );

  // Direct entry starts without a patient until one is picked in the selector; only a
  // patient named in the route that failed to load is an error.
  if (!patient && id) return (
    <div className="space-y-4 p-3 sm:space-y-5 sm:p-4 lg:space-y-6 lg:p-6">
      <PageHeader title="Dispense Medications" icon={Pill} accent="green" onBack={handleBack} />
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-10">
          <AlertCircle className="w-10 h-10 text-[var(--icon-red-text)] mx-auto mb-3 opacity-60" />
          <p className="text-sm font-semibold text-[var(--text-primary)] mb-1">Patient not found</p>
          <p className="text-xs text-[var(--text-secondary)] mb-4">The patient record doesn't exist.</p>
          <Button variant="soft" accent="cyan" size="sm" onClick={handleBack}>Back</Button>
        </div>
      </div>
    </div>
  );

  const patientName = patient ? getPatientName(patient) : '';

  return (
    <div className="space-y-4 p-3 sm:space-y-5 sm:p-4 lg:space-y-6 lg:p-6">

      {/* ── HEADER ──────────────────────────────────────────────────────── */}
      <PageHeader
        title="Dispense Medications"
        subtitle={patientName.toUpperCase()}
        icon={Pill}
        accent="green"
        onBack={handleBack}
        actions={(
          <>
            {prescribedMeds.length > 0 && <PrintFormatToggle doc="prescription" />}
            {prescribedMeds.length > 0 && (
              <Button size="sm" icon={Printer} disabled={printingId === 'all'} onClick={() => handlePrint()}>
                Print All
              </Button>
            )}
            {prescribedMeds.length > 0 && (
              <Button variant="soft" accent="green" size="sm" icon={MessageSquare} onClick={() => setShowSendRx(true)}>
                Send Rx
              </Button>
            )}
            <Button size="sm" icon={RefreshCw} loading={refreshing} onClick={loadData}>
              Refresh
            </Button>
          </>
        )}
      />

      {isDepartmentSelectingAdmin && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-2">
          <label htmlFor="dispense-issuing-department" className="text-xs font-semibold text-[var(--text-secondary)]">Issuing department</label>
          <select
            id="dispense-issuing-department"
            value={selectedIssuingDepartmentId}
            onChange={(event) => setSelectedIssuingDepartmentId(event.target.value)}
            className={cn(INPUT, 'min-w-[220px]')}
          >
            <option value="">Select department</option>
            {departments.filter((department: any) => department.isActive !== false).map((department: any) => (
              <option key={department.id} value={department.id}>{department.name}</option>
            ))}
          </select>
          <span className="text-[11px] text-[var(--text-tertiary)]">Stock will be deducted from this department.</span>
        </div>
      )}

      <SendDocumentModal
        open={showSendRx}
        onClose={() => setShowSendRx(false)}
        patient={patient}
        documentType="prescription"
        entityId={attendance?.id || selectedAttendanceId}
      />

      {/* Patient selection is hidden when the counter ticket is fixed. */}
      {!isCounterTicket && (
        <PatientAttendanceSelector
          patients={patient ? [patient, ...register.filter((p: any) => p.id !== patient.id)] : register}
          attendances={allAttendances}
          selectedPatientId={selectedPatientId}
          selectedAttendanceId={selectedAttendanceId}
          onPatientSelect={async pid => {
            setSelectedPatientId(pid);
            setAllAttendances([]);
            setSelectedAttendanceId('');
            setAttendance(null);
            setPrescriptions([]);
            // Resolve the patient before the visits: the picker auto-selects an open visit as
            // soon as they arrive, and the banner renders that visit's patient details.
            let resolved: any = null;
            try { resolved = await fetchPatient(pid); } catch { /* fall back to the visit's own patient */ }
            setPatient(resolved);
            let rows: any[] = [];
            try {
              // Only the selected patient's visits are needed; the register-wide list is no
              // longer held in the store.
              rows = (await getAttendances({ patientId: pid })) || [];
              setAllAttendances(rows);
              if (!resolved) {
                const visit = rows.find((a: any) => a.Patient || a.patient);
                resolved = visit?.Patient ?? visit?.patient ?? null;
                if (resolved) setPatient(resolved);
              }
            } catch {
              setAllAttendances([]);
            }
            // Open the visit that still owes the pharmacy a prescription, not merely the
            // most recent one; otherwise the screen opens on a visit with nothing to dispense.
            const best = pickVisit(rows, hasPrescribedWork) as any;
            if (best) {
              setSelectedAttendanceId(best.id);
              setAttendance(best);
              setPrescriptions((best.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
            }
          }}
          onAttendanceSelect={handleAttendanceChange}
          onClearSelection={() => { setSelectedAttendanceId(''); setAttendance(null); setPrescriptions([]); }}
        />
      )}

      {/* Shared patient/visit banner used by Medical Entries and diagnostic workflows. */}
      {patient && attendance && (
        <PatientVisitHeader
          patient={patient}
          attendance={attendance}
          accent="green"
          fields={[
            { label: 'Payment Mode', value: paymentLabel },
            { label: 'Balance', value: `GHS ${toNum(attendance.outstandingBalance).toFixed(2)}` },
          ]}
          aside={canDispense ? (
            <Badge tone="green" dot size="sm">Ready to dispense</Badge>
          ) : undefined}
        />
      )}

      <div className="flex flex-wrap items-stretch gap-2">
        <div className="min-w-0 flex-1 basis-[320px]">
          <AllergyBanner
            patientId={patient?.id || selectedPatientId}
            allergies={patient?.allergies}
            allergyReviewStatus={attendance?.allergyReviewStatus}
          />
        </div>

        {/* ── ALERT BANNERS ───────────────────────────────────────────────── */}
        {attendance && !canDispense && (
          <div className="flex min-w-0 flex-1 basis-[320px] items-center gap-2.5 px-3 py-2 rounded-lg border border-[var(--icon-yellow-text)] bg-[var(--icon-yellow-bg)]">
          <AlertCircle className="w-4 h-4 text-[var(--icon-yellow-text)] flex-shrink-0" />
          <p className="text-xs font-medium text-[var(--icon-yellow-text)]">
            This visit is <strong>{attendance.status}</strong> — medications can be viewed but not dispensed.
          </p>
            </div>
        )}
      </div>

      {!selectedAttendanceId && (
        <>
          <WorklistViewControls department="pharmacy" />
          <QueuedVisits
            title="Dispensing queue"
            description="Prescriptions waiting to be filled — pick a visit to dispense"
            icon={Pill}
            accent="green"
            rows={queueRows}
            loading={queueLoading}
            emptyMessage="No prescriptions are waiting. Open the dispensing list to review dispensed history."
            onOpen={openQueuedVisit}
            onRefresh={loadQueue}
            onViewAll={() => navigate('/dashboard/pharmacy')}
          />
        </>
      )}

      {selectedAttendanceId && attendance && (
        <>
          {/* ── STATS STRIP ───────────────────────────────────────────── */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
            <StatCard label="To dispense" value={pendingDispenseCount} icon={Pill} accent="purple" />
            <StatCard label="Dispensed" value={dispensedHistory.length} icon={CheckCircle} accent="green" />
            <StatCard label="Total prescribed" value={prescribedMeds.length} icon={FileText} accent="cyan" />
          </div>

          {/* ═══════════════════════════════════════════════════════════
              PRESCRIBED MEDICATIONS — column-card grid
              ═══════════════════════════════════════════════════════════ */}
          <div className="mb-3 flex w-fit max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] p-1">
            <button type="button" onClick={() => setMedicationSectionTab('medications')}
              className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${medicationSectionTab === 'medications' ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-main)]'}`}>
              Prescribed Medications <span className="ml-1 inline-block opacity-75">({prescriptions.length})</span>
            </button>
            {!isCounterTicket ? (
              <button type="button" onClick={() => setMedicationSectionTab('consumables')}
                className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${medicationSectionTab === 'consumables' ? 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-main)]'}`}>
                Consumables Issued <span className="ml-1 inline-block opacity-75">({consumableUses.length})</span>
              </button>
            ) : null}
          </div>
          {medicationSectionTab === 'medications' && (
          <Card
            padded={false}
            icon={Package}
            accent="purple"
            title={(
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  Prescribed Medications
                  {prescribedMeds.length > 0 && <Badge tone="purple">{prescribedMeds.length}</Badge>}
                </span>
                {canDispense && !isCounterTicket && ['admin', 'super_admin', 'pharmacist'].includes(role) && (
                  <Button size="sm" variant="soft" accent="green" icon={Plus} onClick={() => { setReplacementTarget(null); setIsAddMedicationOpen(true); }}>
                    Add Medication
                  </Button>
                )}
              </span>
            )}
          >
            {prescribedMeds.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3">
                <div className="opacity-20"><Package className="w-10 h-10" /></div>
                <p className="text-xs text-[var(--text-tertiary)]">No pending prescriptions for this visit</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-color)]">
                <div className="overflow-x-auto border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2">
                  <div className="grid min-w-[1180px] grid-cols-[minmax(0,2.3fr)_minmax(0,1.7fr)_minmax(0,0.65fr)_minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.65fr)_minmax(0,0.75fr)_minmax(0,1.1fr)] gap-3 text-[9px] font-bold uppercase tracking-wide text-[var(--text-tertiary)]">
                    <span>Medication</span><span>Prescription details</span><span>Quantity</span><span>Stock</span><span>Prescribed by</span><span>Date</span><span>Time</span><span>Status</span><span className="text-right">Actions</span>
                  </div>
                </div>
                {prescribedMeds.map((med: any) => {
                  const stock = getStockFor(med);
                  const avail = getDepartmentAvailable(stock);
                  const dispensedQty = toNum(med.dispensedQuantity, 0);
                  const hasStock = avail > 0;
                  const noStock = avail === 0;
                  const isDispensed = med.status === 'dispensed' || med.status === 'administered';
                  const prescriberName =
                    med.prescribedBy?.fullName ||
                    med.prescriber?.fullName ||
                    med.User_Medication_prescribedByIdToUser?.fullName ||
                    med.prescribedByName ||
                    '—';
                  const prescribedAtRaw = med.prescribedAt || med.createdAt || attendance?.dateTime;
                  const status = isDispensed ? 'dispensed' : med.dispensingStartedAt ? 'in_progress' : 'prescribed';
                  return (
                    <article key={med.id} className="px-3 py-3 hover:bg-[var(--bg-main)]/50 transition-colors">
                      <div className="min-w-0 overflow-x-auto">
                        <div className="grid min-w-[1180px] grid-cols-[minmax(0,2.3fr)_minmax(0,1.7fr)_minmax(0,0.65fr)_minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.65fr)_minmax(0,0.75fr)_minmax(0,1.1fr)] items-center gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <Pill className="h-4 w-4 shrink-0 text-[var(--icon-purple-text)]" />
                            <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] text-xs font-semibold leading-snug text-[var(--text-primary)]" title={med.name}>{med.name}</span>
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs text-[var(--text-primary)]" title={[formatPrescriptionDisplay(med.dosage, med.frequency, med.duration), med.route].filter(Boolean).join(' X ')}>
                              {[formatPrescriptionDisplay(med.dosage, med.frequency, med.duration), med.route].filter(Boolean).join(' X ') || 'As directed'}
                            </p>
                            {med.instructions && <p className="truncate text-[10px] text-[var(--text-tertiary)]" title={med.instructions}>{med.instructions}</p>}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] text-[var(--text-tertiary)]">Quantity</p>
                            <p className="text-xs font-semibold text-[var(--text-primary)]">{toNum(med.quantity, 1)} {stock?.unitOfMeasure || 'units'}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] text-[var(--text-tertiary)]">Stock</p>
                            <p className={`text-xs font-semibold ${noStock ? 'text-[var(--icon-red-text)]' : 'text-[var(--icon-green-text)]'}`}>{avail}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] text-[var(--text-tertiary)]">Prescribed by</p>
                            <p className="truncate text-xs font-medium text-[var(--text-primary)]" title={prescriberName}>{prescriberName}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs text-[var(--text-primary)]">{formatDate(prescribedAtRaw)}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs tabular-nums text-[var(--text-primary)]">{formatTime(prescribedAtRaw)}</p>
                          </div>
                          <div className="flex min-w-0 items-center">
                            <StatusBadge status={status} />
                          </div>
                          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                            <Button size="sm" variant="ghost" iconOnly icon={Printer} aria-label="Print prescription" disabled={printingId === med.id} onClick={() => handlePrint(med)} />
                            {!isDispensed && canDispense && (
                              <Button size="sm" variant="soft" accent="green" loading={dispensingId === med.id} disabled={!hasStock || dispensingId === med.id} onClick={() => handleDispenseClick(med)}>
                                {med.dispensingStartedAt ? 'Continue' : 'Dispense'}
                              </Button>
                            )}
                            {!isDispensed && canDispense && !hasStock && ['admin', 'super_admin', 'pharmacist'].includes(role) && (
                              <>
                                <Button size="sm" variant="secondary" icon={Pill}
                                  onClick={() => { setReplacementTarget(med); setIsAddMedicationOpen(true); }}>
                                  Substitute
                                </Button>
                                <Button size="sm" variant="ghost" iconOnly icon={Trash2}
                                  aria-label={`Remove ${med.name} prescription`}
                                  onClick={() => handleRemovePendingMedication(med)} />
                              </>
                            )}
                            {!isDispensed && !canDispense && <span className="text-[10px] text-[var(--text-tertiary)]">Unavailable</span>}
                            {isDispensed && <span className="text-[10px] font-medium text-[var(--icon-green-text)]">{dispensedQty} dispensed</span>}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </Card>

          )}
          {!isCounterTicket && medicationSectionTab === 'consumables' && (
          <Card
            padded={false}
            icon={Package}
            accent="cyan"
            title={(
              <span className="flex items-center gap-2">
                Consumables Used
                <Badge tone="cyan">{consumableUses.length}</Badge>
              </span>
            )}
            actions={canDispense ? (
              <Button
                size="sm"
                variant="soft"
                accent="cyan"
                icon={Plus}
                onClick={() => { setEditingConsumable(null); setIsConsumableModalOpen(true); }}
              >
                Add Consumable
              </Button>
            ) : undefined}
          >
            <ConsumableUsesPanel uses={consumableUses}
              onEdit={canDispense ? use => { setEditingConsumable(use); setIsConsumableModalOpen(true); } : undefined}
              onDelete={canDispense ? handleDeleteConsumable : undefined} />
          </Card>

          )}

          {/* ═══════════════════════════════════════════════════════════
              DISPENSED THIS VISIT — SAME column-card grid
              ═══════════════════════════════════════════════════════════ */}
          <Card
            padded={false}
            icon={History}
            accent="green"
            title={(
              <span className="flex items-center gap-2">
                Dispensed This Visit
                <Badge tone="green">{dispensedHistory.length}</Badge>
              </span>
            )}
            actions={dispensedHistory.length > 0 ? (
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold">
                  Total value
                </span>
                <span className="text-sm font-bold text-[var(--icon-green-text)]">
                  GHS {dispensedTotal.toFixed(2)}
                </span>
              </div>
            ) : undefined}
          >

            {dispensedHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-5 py-14 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--icon-green-bg)]">
                  <History className="h-7 w-7 text-[var(--icon-green-text)]" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">No medicines dispensed yet</p>
                  <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                    Dispensed prescriptions for this visit will appear here.
                  </p>
                </div>
                {pendingDispenseCount > 0 && (
                  <Badge tone="purple">{pendingDispenseCount} awaiting dispensing</Badge>
                )}
              </div>
            ) : (
              <>
                {/* Desktop: fixed, aligned columns with one shared header */}
                <div className="hidden xl:block">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1280px] table-fixed border-collapse">
                      <colgroup>
                        <col className="w-[28%]" />
                        <col className="w-[18%]" />
                        <col className="w-[9%]" />
                        <col className="w-[8%]" />
                        <col className="w-[9%]" />
                        <col className="w-[10%]" />
                        <col className="w-[7%]" />
                        <col className="w-[11%]" />
                      </colgroup>
                      <thead>
                        <tr className="border-y border-[var(--border-color)] bg-[var(--bg-main)] text-left">
                          {['Medication', 'Prescription', 'Dispensed qty', 'Unit selling price', 'Line total', 'Dispensed by', 'Date & time', 'Actions'].map((label, index) => (
                            <th key={label} className={cn(
                              'px-3 py-3 text-[9px] font-bold uppercase tracking-[0.09em] text-[var(--text-tertiary)]',
                              index === 7 && 'text-right',
                            )}>{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-color)]">
                        {dispensedHistory.map((med: any) => {
                          const qty = toNum(med.dispensedQuantity, toNum(med.quantity, 1));
                          const unitPrice = toNum(med.dispensedUnitPrice, getPayerSellingPrice(med, attendance?.paymentMode));
                          const total = unitPrice * qty;
                          const dispenserName = med.dispensedBy?.fullName ||
                            med.User_Medication_dispensedByIdToUser?.fullName ||
                            med.dispensedByName || '—';
                          return (
                            <tr key={med.id} className="align-middle transition-colors hover:bg-[var(--bg-main)]/70">
                              <td className="px-3 py-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--icon-green-bg)]">
                                    <CheckCircle className="h-4 w-4 text-[var(--icon-green-text)]" />
                                  </span>
                                  <div className="min-w-0">
                                    <p className="break-words text-xs font-semibold leading-snug text-[var(--text-primary)]" title={med.name}>{med.name}</p>
                                    {med.batchNumber && <p className="mt-0.5 truncate text-[10px] text-[var(--text-tertiary)]">Batch: {med.batchNumber}</p>}
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] leading-tight text-[var(--text-secondary)]">
                                  <span className="font-semibold text-[var(--text-primary)]">{med.dosage || 'As directed'}</span>
                                  {med.frequency && <span>· {med.frequency}</span>}
                                  {med.duration && <span>· {med.duration}</span>}
                                  {med.route && <span>· {med.route}</span>}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <span className="inline-flex min-w-10 items-center justify-center rounded-lg border border-[var(--icon-green-text)]/20 bg-[var(--icon-green-bg)] px-2.5 py-1 text-sm font-bold tabular-nums text-[var(--icon-green-text)]">{qty}</span>
                                <span className="ml-1.5 text-[10px] text-[var(--text-tertiary)]">{med.StockItem?.unitOfMeasure || ''}</span>
                              </td>
                              <td className="px-3 py-3 text-xs font-medium tabular-nums text-[var(--text-secondary)]">GHS {unitPrice.toFixed(2)}</td>
                              <td className="px-3 py-3 text-xs font-bold tabular-nums text-[var(--text-primary)]">GHS {total.toFixed(2)}</td>
                              <td className="px-3 py-3">
                                <span className="block truncate text-[11px] text-[var(--text-secondary)]" title={dispenserName}>{dispenserName}</span>
                              </td>
                              <td className="px-3 py-3">
                                <p className="text-[11px] text-[var(--text-primary)]">{formatDate(med.dispensedAt)}</p>
                                <p className="mt-0.5 text-[10px] text-[var(--text-tertiary)]">{formatTime(med.dispensedAt)}</p>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex justify-end gap-1">
                                  {canCorrectDispensed && (
                                    <>
                                      <Button size="sm" variant="ghost" iconOnly icon={Pencil}
                                        aria-label="Edit dispensed quantity"
                                        disabled={correctingMedicationId === med.id}
                                        onClick={() => setCorrectionModal({ medication: med, mode: 'edit' })} />
                                      <Button size="sm" variant="ghost" iconOnly icon={Trash2}
                                        aria-label="Return and delete dispensed medication"
                                        disabled={correctingMedicationId === med.id}
                                        onClick={() => setCorrectionModal({ medication: med, mode: 'delete' })} />
                                    </>
                                  )}
                                  <Button size="sm" variant="ghost" iconOnly icon={Printer}
                                    aria-label="Re-print dispensing receipt"
                                    disabled={printingId === med.id}
                                    onClick={() => handlePrint(med)} />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Tablet and mobile: readable stacked rows, no squeezed columns */}
                <div className="divide-y divide-[var(--border-color)] xl:hidden">
                  {dispensedHistory.map((med: any) => {
                    const qty = toNum(med.dispensedQuantity, toNum(med.quantity, 1));
                    const unitPrice = toNum(med.dispensedUnitPrice, getPayerSellingPrice(med, attendance?.paymentMode));
                    const total = unitPrice * qty;
                    const dispenserName = med.dispensedBy?.fullName ||
                      med.User_Medication_dispensedByIdToUser?.fullName ||
                      med.dispensedByName || '—';
                    return (
                      <article key={med.id} className="space-y-3 p-4 transition-colors hover:bg-[var(--bg-main)]/50">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--icon-green-bg)]">
                            <CheckCircle className="h-4 w-4 text-[var(--icon-green-text)]" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{med.name}</p>
                            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{[formatPrescriptionDisplay(med.dosage, med.frequency, med.duration), med.route].filter(Boolean).join(' X ') || 'As directed'}</p>
                          </div>
                          <StatusBadge status="dispensed" />
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] p-3 sm:grid-cols-4">
                          <Col label="Quantity"><p className="text-sm font-bold tabular-nums text-[var(--text-primary)]">{qty}</p></Col>
                          <Col label="Unit selling price"><p className="text-xs font-medium tabular-nums text-[var(--text-primary)]">GHS {unitPrice.toFixed(2)}</p></Col>
                          <Col label="Line total"><p className="text-xs font-bold tabular-nums text-[var(--icon-green-text)]">GHS {total.toFixed(2)}</p></Col>
                          <Col label="Batch"><p className="truncate text-xs text-[var(--text-primary)]">{med.batchNumber || '—'}</p></Col>
                          <Col label="Dispensed by"><p className="truncate text-xs text-[var(--text-primary)]">{dispenserName}</p></Col>
                          <Col label="Dispensed on"><p className="text-xs text-[var(--text-primary)]">{formatDate(med.dispensedAt)}</p><p className="text-[10px] text-[var(--text-tertiary)]">{formatTime(med.dispensedAt)}</p></Col>
                        </div>
                        <div className="flex flex-wrap justify-end gap-2">
                          {canCorrectDispensed && (
                            <>
                              <Button size="sm" variant="secondary" icon={Pencil}
                                disabled={correctingMedicationId === med.id}
                                onClick={() => setCorrectionModal({ medication: med, mode: 'edit' })}>Edit quantity</Button>
                              <Button size="sm" variant="ghost" icon={Trash2}
                                disabled={correctingMedicationId === med.id}
                                onClick={() => setCorrectionModal({ medication: med, mode: 'delete' })}>Return & delete</Button>
                            </>
                          )}
                          <Button size="sm" variant="secondary" icon={Printer}
                            disabled={printingId === med.id}
                            onClick={() => handlePrint(med)}>Re-print receipt</Button>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-3">
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <FileText className="h-4 w-4 text-[var(--text-tertiary)]" />
                    <span><strong className="text-[var(--text-primary)]">{dispensedHistory.length}</strong> medicine{dispensedHistory.length === 1 ? '' : 's'} dispensed</span>
                  </div>
                  <div className="text-right">
                    <p className="text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--text-tertiary)]">Visit medication total</p>
                    <p className="text-lg font-bold tabular-nums text-[var(--icon-green-text)]">GHS {dispensedTotal.toFixed(2)}</p>
                  </div>
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {/* ── MODALS ──────────────────────────────────────────────────────── */}
      {correctionModal && (
        <DispensedCorrectionModal
          medication={correctionModal.medication}
          mode={correctionModal.mode}
          isProcessing={correctingMedicationId === correctionModal.medication.id}
          onClose={() => setCorrectionModal(null)}
          onConfirm={handleConfirmDispensedCorrection}
        />
      )}

      {dispenseModal.isOpen && dispenseModal.medication && (
        <DispenseModal
          medication={dispenseModal.medication}
          stockItem={dispenseModal.stockItem}
          paymentMode={attendance?.paymentMode}
          onConfirm={handleConfirmDispense}
          onClose={() => setDispenseModal({ isOpen: false, medication: null, stockItem: null })}
          isProcessing={dispensingId === dispenseModal.medication?.id}
        />
      )}

      {attendance && !isCounterTicket && (
        <MedicationModal
          isOpen={isAddMedicationOpen}
          onClose={() => setIsAddMedicationOpen(false)}
          onSuccess={async () => {
            setIsAddMedicationOpen(false);
            if (!attendance?.id) return;
            const target = replacementTarget;
            if (target) {
              try {
                await removeMedicationFromEncounter(attendance.id, target.id);
                success('Medication substituted', `${target.name} was replaced with the newly added prescription.`);
              } catch (err: any) {
                toastError('Substitute added; original still pending', err?.response?.data?.message || 'The new medicine was added, but the original prescription could not be removed. Remove it after checking the visit.');
              }
            } else {
              success('Medication added', 'The prescription has been added to this visit. You can set or correct its dispensing quantity from this page.');
            }
            setReplacementTarget(null);
            await Promise.all([getStockItems(), calculateBill(attendance.id)]);
            const refreshed = await getAttendance(attendance.id);
            if (refreshed?.id === attendance.id) {
              setAttendance(refreshed);
              setPrescriptions((refreshed.Medication || []).filter((m: any) => ['prescribed', 'dispensed'].includes(m.status)));
              setAllAttendances((items) => items.map((item) => item.id === attendance.id ? refreshed : item));
            }
          }}
          attendanceId={attendance.id}
          stockItems={stockItems}
          canAdd={canDispense && ['admin', 'super_admin', 'pharmacist'].includes(role)}
          userId={user?.id}
          allergies={patient?.allergies || []}
          initialInstructions={replacementTarget ? `Pharmacy substitution for ${replacementTarget.name} due to stock unavailability.` : undefined}
        />
      )}

      {attendance && !isCounterTicket && (
        <ConsumableModal
          isOpen={isConsumableModalOpen}
          onClose={() => { setIsConsumableModalOpen(false); setEditingConsumable(null); }}
          onSuccess={afterConsumableChange}
          encounterId={attendance.id}
          stockItems={stockItems}
          canAdd={!!canDispense}
          existingUse={editingConsumable}
        />
      )}
    </div>
  );
}