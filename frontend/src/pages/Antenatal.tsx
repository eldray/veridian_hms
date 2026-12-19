import { attendanceAdmissionType } from '../utils/admissionType';
import { formatDate } from '../utils/dateFormat';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/Antenatal.tsx — restructured
import { normalizePrescriptionFrequency, normalizePrescriptionDuration } from '../utils/prescriptionDisplay';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { confirmDialog } from '../context/ConfirmDialog';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useAntenatalStore } from '../store/antenatalStore';
import { useDeliveryStore } from '../store/deliveryStore';
import { usePostnatalStore } from '../store/postnatalStore';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useMedicalServicesStore } from '../store/medicalServicesStore';
import { useStockStore } from '../store/stockStore';
import { useAuthStore } from '../store/authStore';
import { useToast, useToastStore } from '../store/toastStore';
import { useWardStore } from '../store/wardStore';
import { useAdmissionStore } from '../store/admissionStore';
import { getPatientName } from '../utils/patient';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { VitalsDisplay } from '../components/medical-entries/VitalsDisplay';
import { ANCBookingModal } from '../components/antenatal/ANCBookingModal';
import { ANCVisitModal } from '../components/antenatal/ANCVisitModal';
import { DeliveryModal } from '../components/delivery/DeliveryModal';
import { PostnatalModal } from '../components/postnatal/PostnatalModal';
import { DiagnosisModal } from '../components/medical-entries/modals/DiagnosisModal';
import { LabTestModal } from '../components/medical-entries/modals/LabTestModal';
import { ProcedureModal } from '../components/medical-entries/modals/ProcedureModal';
import { MedicationModal } from '../components/medical-entries/modals/MedicationModal';
import { ScanModal } from '../components/medical-entries/modals/ScanModal';
import { getScanDisplayName, humanScanModality } from '../utils/scan';
import { PatientVisitHeader } from '../components/ui/PatientVisitHeader';
import { AllergyBanner } from '../components/patients/AllergyBanner';

import { moduleLicensed } from '../config/access';
import { useLicenseStore } from '../store/licenseStore';
import {
  ChevronLeft, RefreshCw, X, Stethoscope, Pill, FlaskConical, Scissors,
  Scan, FileText, Activity, AlertCircle, Plus, Trash2, Edit, User, Calendar,
  Baby, Heart, Droplet, Shield, CheckCircle, Clock, AlertTriangle, Syringe,
  Ruler, Weight, TrendingUp, Eye, Hospital, Bed, Building2, Moon, Sun,
  ClipboardList, ArrowRight, Gauge, Thermometer, Wind, Droplets,
} from 'lucide-react';

const getEntityId = (e: { id?: string; _id?: string } | null) => e?._id || e?.id;
type ModalType = 'diagnosis' | 'lab' | 'procedure' | 'medication' | 'scan' | 'anc_booking' | null;
type TabKey = 'clinical' | 'anc' | 'delivery' | 'postnatal' | 'vitals';

// ── Shared primitives ─────────────────────────────────────────────────────────
const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const map: Record<string, string> = {
    pending: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]',
    requested: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]',
    scheduled: 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]',
    prescribed: 'bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)]',
    completed: 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]',
    cancelled: 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]',
    dispensed: 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]',
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${map[status?.toLowerCase()] ?? 'bg-[var(--bg-main)] text-[var(--text-secondary)]'}`}>
      {status}
    </span>
  );
};

const RiskBadge: React.FC<{ risk: string }> = ({ risk }) => {
  const map: Record<string, string> = {
    low: 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]',
    medium: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]',
    high: 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]',
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${map[risk?.toLowerCase()] ?? map.low}`}>
      {risk?.toUpperCase()} RISK
    </span>
  );
};

const SectionCard: React.FC<{
  icon: React.ReactNode; title: string; count?: number;
  countCls?: string; action?: React.ReactNode; children: React.ReactNode; maxH?: string;
}> = ({ icon, title, count, countCls = 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]', action, children, maxH = 'max-h-72' }) => (
  <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] overflow-hidden flex flex-col">
    <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-main)] flex-shrink-0">
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-xs font-semibold text-[var(--text-primary)] tracking-tight">{title}</span>
        {count !== undefined && count > 0 && (
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${countCls}`}>{count}</span>
        )}
      </div>
      {action}
    </div>
    <div className={`${maxH} overflow-y-auto`} style={{ scrollbarWidth: 'thin', scrollbarColor: 'var(--border-color) transparent' }}>
      {children}
    </div>
  </div>
);

const EmptySlate: React.FC<{ icon: React.ReactNode; label: string; action?: React.ReactNode }> = ({ icon, label, action }) => (
  <div className="flex flex-col items-center justify-center py-10 gap-2.5">
    <div className="opacity-20">{icon}</div>
    <p className="text-xs text-[var(--text-tertiary)]">{label}</p>
    {action}
  </div>
);

const AddBtn: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
  <button onClick={onClick}
    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold
      bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]
      hover:opacity-90 transition-all">
    <Plus className="w-3 h-3" />{label}
  </button>
);

const DelBtn: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button onClick={onClick}
    className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-red-text)] hover:bg-[var(--icon-red-bg)] transition-all">
    <Trash2 className="w-3.5 h-3.5" />
  </button>
);

const TH: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <th className="px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] whitespace-nowrap">{children}</th>
);
const TD: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <td className={`px-3 py-2 text-[var(--text-secondary)] text-xs ${className}`}>{children}</td>
);
const TDp: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <td className="px-3 py-2 text-[var(--text-primary)] text-xs font-medium">{children}</td>
);

const NoteCard: React.FC<{ author: string; date?: string; text?: string }> = ({ author, date, text }) => (
  <div className="bg-[var(--bg-card)] rounded-lg p-3 border border-[var(--border-color)]">
    <div className="flex items-center justify-between mb-1.5">
      <span className="text-[10px] font-bold text-[var(--icon-cyan-text)]">{author}</span>
      {date && <span className="text-[9px] text-[var(--text-tertiary)]">{new Date(date).toLocaleString()}</span>}
    </div>
    {text && <p className="text-[11px] text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">{text}</p>}
  </div>
);

const Col: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className = '' }) => (
  <div className={`min-w-0 ${className}`}>
    <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] leading-tight mb-0.5">{label}</p>
    <div className="leading-tight">{children}</div>
  </div>
);

// ── Modal shell ───────────────────────────────────────────────────────────────
const ModalShell: React.FC<{ title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; maxW?: string }> =
  ({ title, subtitle, onClose, children, footer, maxW = 'max-w-2xl' }) => (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative bg-[var(--bg-card)] rounded-xl w-full ${maxW} border border-[var(--border-color)] overflow-hidden flex flex-col`}
        style={{ maxHeight: '85vh', boxShadow: 'var(--shadow-md)' }}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-color)] bg-[var(--bg-main)] flex-shrink-0">
          <div>
            <p className="text-sm font-bold text-[var(--text-primary)]">{title}</p>
            {subtitle && <p className="text-[11px] text-[var(--text-tertiary)] mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--border-color)] transition-all">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5" style={{ scrollbarWidth: 'thin' }}>{children}</div>
        {footer && <div className="flex-shrink-0 px-5 py-3.5 border-t border-[var(--border-color)] bg-[var(--bg-main)]">{footer}</div>}
      </div>
    </div>
  );

const DetailRow: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div>
    <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)] mb-0.5">{label}</p>
    <p className="text-xs font-medium text-[var(--text-primary)]">{value || '—'}</p>
  </div>
);

// ── Bed/Ward Selection Modal for Antenatal ────────────────────────────────────
const BedWardSelectionModalAntenatal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (bedId: string, wardId: string, wardName: string, bedNumber: string) => Promise<void>;
  admissionType: 'antenatal_observation' | 'delivery' | 'postpartum_observation';
  isLoading: boolean;
}> = ({ isOpen, onClose, onConfirm, admissionType, isLoading }) => {
  const { wards, availableBeds, getWards, getAvailableBeds, isLoading: wardsLoading } = useWardStore();
  const [selectedWardId, setSelectedWardId] = useState('');
  const [selectedBedId, setSelectedBedId] = useState('');
  const [availableBedsInWard, setAvailableBedsInWard] = useState<any[]>([]);
  const [selectedWardName, setSelectedWardName] = useState('');
  const [selectedBedNumber, setSelectedBedNumber] = useState('');

  useEffect(() => {
    if (isOpen) {
      getWards();
      getAvailableBeds();
    }
  }, [isOpen]);

  useEffect(() => {
    if (selectedWardId) {
      const wardBeds = availableBeds.filter(bed => bed.wardId === selectedWardId);
      setAvailableBedsInWard(wardBeds);
      setSelectedBedId('');
      setSelectedBedNumber('');
    } else {
      setAvailableBedsInWard([]);
    }
  }, [selectedWardId, availableBeds]);

  const handleConfirm = () => {
    if (!selectedWardId || !selectedBedId) return;
    onConfirm(selectedBedId, selectedWardId, selectedWardName, selectedBedNumber);
  };

  const getTitle = () => {
    switch (admissionType) {
      case 'antenatal_observation': return 'Admit for Antenatal Observation';
      case 'delivery': return 'Admit for Delivery';
      case 'postpartum_observation': return 'Admit for Postpartum Observation';
      default: return 'Assign Bed';
    }
  };

  const getSubtitle = () => {
    switch (admissionType) {
      case 'antenatal_observation': return 'Patient needs bed rest / monitoring during pregnancy';
      case 'delivery': return 'Patient in active labor - needs delivery bed';
      case 'postpartum_observation': return 'Post-delivery monitoring (24-72 hours)';
      default: return '';
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-2xl border border-[var(--border-color)] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
          <div className="flex items-center gap-2">
            <Bed className="w-4 h-4 text-[var(--icon-cyan-text)]" />
            <span className="text-sm font-bold text-[var(--text-primary)]">{getTitle()}</span>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-[var(--border-color)]">
            <X className="w-4 h-4 text-[var(--text-tertiary)]" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
          <div className="flex items-start gap-3 p-3 rounded-lg bg-[var(--icon-cyan-bg)] border border-[var(--border-color)]">
            <AlertCircle className="w-4 h-4 text-[var(--icon-cyan-text)] flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">Maternal Bed Assignment Required</p>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{getSubtitle()}</p>
            </div>
          </div>

          {wardsLoading ? (
            <div className="flex justify-center py-8">
              <div className="w-8 h-8 border-2 border-[var(--icon-cyan-text)] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : (
            <>
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-2">
                  <Building2 className="w-3.5 h-3.5" />
                  Step 1: Select Ward
                </label>
                <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {wards.filter(w => w.isActive !== false && (w.wardType === 'maternity' || w.wardType === 'delivery' || w.wardType === 'antenatal')).map((ward) => {
                    const availableCount = availableBeds.filter(b => b.wardId === ward.id).length;
                    const isSelected = selectedWardId === ward.id;
                    return (
                      <button
                        key={ward.id}
                        onClick={() => { setSelectedWardId(ward.id); setSelectedWardName(ward.wardName); }}
                        className={`p-3 rounded-lg border text-left transition-all ${isSelected
                          ? 'border-[var(--icon-cyan-text)] bg-[var(--icon-cyan-bg)] ring-1 ring-[var(--icon-cyan-text)]'
                          : 'border-[var(--border-color)] hover:border-[var(--icon-cyan-text)] hover:bg-[var(--bg-main)]'
                          }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-[var(--text-primary)]">{ward.wardName}</span>
                          {availableCount > 0 ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]">
                              {availableCount} beds
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]">
                              Full
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-[var(--text-tertiary)] mt-1">
                          Type: {ward.wardType} · Total: {ward.totalBeds}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedWardId && (
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-2">
                    <Bed className="w-3.5 h-3.5" />
                    Step 2: Select Bed in {selectedWardName}
                  </label>
                  {availableBedsInWard.length === 0 ? (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-[var(--icon-red-bg)] border border-[var(--border-color)]">
                      <AlertTriangle className="w-4 h-4 text-[var(--icon-red-text)]" />
                      <span className="text-xs text-[var(--text-secondary)]">No available beds in this ward. Please select another ward.</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {availableBedsInWard.map((bed) => (
                        <button
                          key={bed.id}
                          onClick={() => { setSelectedBedId(bed.id); setSelectedBedNumber(bed.bedNumber); }}
                          className={`p-2 rounded-lg border text-center transition-all ${selectedBedId === bed.id
                            ? 'border-[var(--icon-cyan-text)] bg-[var(--icon-cyan-bg)] ring-1 ring-[var(--icon-cyan-text)]'
                            : 'border-[var(--border-color)] hover:border-[var(--icon-cyan-text)] hover:bg-[var(--bg-main)]'
                            }`}
                        >
                          <Bed className="w-4 h-4 mx-auto mb-1 text-[var(--text-secondary)]" />
                          <span className="text-xs font-semibold text-[var(--text-primary)]">Bed {bed.bedNumber}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex gap-3 px-5 py-4 border-t border-[var(--border-color)] bg-[var(--bg-main)]">
          <button
            onClick={handleConfirm}
            disabled={!selectedWardId || !selectedBedId || isLoading}
            className="flex-1 py-2 rounded-lg text-sm font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]
              hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {isLoading ? 'Processing...' : 'Confirm Admission'}
          </button>
          <button onClick={onClose}
            className="flex-1 py-2 rounded-lg text-sm font-semibold border border-[var(--border-color)]
              text-[var(--text-secondary)] hover:bg-[var(--bg-main)] transition-all">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

// ═════════════════════════════════════════════════════════════════════════════
export default function Antenatal() {
  const goBack = useSmartBack('/dashboard/maternal-waiting-list');
  const navigate = useNavigate();
  const routerLocation = useLocation();
  const { attendanceId: urlAttendanceId } = useParams();
  const { success, error: toastError } = useToast();
  const addToast = useToastStore(state => state.addToast);
  const { user } = useAuthStore();

  const { patients, loadPatients } = usePatientStore();
  const {
    attendances, currentAttendance, getAttendance, getAttendances,
    removeDiagnosis, removeLabTest, removeProcedure, removeMedication, removeScan,
    canAddMedicalEntries, getVitalsByAttendance, calculateBill, updateAttendance,
  } = useAttendanceStore();
  const { diagnoses, labTestTemplates, procedureTemplates, scanTemplates,
    getDiagnoses, getLabTestTemplates, getProcedureTemplates, getScanTemplates } = useMedicalServicesStore();
  const { stockItems, getStockItems } = useStockStore();

  const { currentRecord, currentVisits, getActiveAntenatalRecordByPatient, getANCVisitsByAntenatalRecord,
    registerAntenatalBooking, recordANCVisit, updateANCVisit, isLoading: ancLoading } = useAntenatalStore();

  const { deliveries, getDeliveryRecords, deleteDeliveryRecord } = useDeliveryStore();
  const { postnatalRecords, getPostnatalRecords, deletePostnatalRecord } = usePostnatalStore();

  const { updateBed } = useWardStore();
  const { createAdmission } = useAdmissionStore();

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [selectedAttendanceId, setSelectedAttendanceId] = useState('');
  const [latestVitals, setLatestVitals] = useState<any>(null);
  const [allVitals, setAllVitals] = useState<any[]>([]);

  const visitBP = (v: any) =>
    v?.attendance?.Vitals?.[0]?.bloodPressure
    || (v?.attendanceId === selectedAttendanceId ? latestVitals?.bloodPressure : undefined)
    || v?.bloodPressure
    || '—';

  const [activeTab, setActiveTab] = useState<TabKey>('clinical');
  const [modalType, setModalType] = useState<ModalType>(null);
  const [noteModal, setNoteModal] = useState<{ section: 'clinical' | 'treatment'; index: number | null; text: string } | null>(null);
  const [savingNote, setSavingNote] = useState(false);

  const [showANCVisitModal, setShowANCVisitModal] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState('');
  const [editingVisit, setEditingVisit] = useState<any>(null);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [editingDelivery, setEditingDelivery] = useState<any>(null);
  const [showPostnatalModal, setShowPostnatalModal] = useState(false);
  const [editingPostnatal, setEditingPostnatal] = useState<any>(null);

  const [selectedVisit, setSelectedVisit] = useState<any>(null);
  const [showVisitDetails, setShowVisitDetails] = useState(false);
  const [selectedDelivery, setSelectedDelivery] = useState<any>(null);
  const [showDeliveryDetails, setShowDeliveryDetails] = useState(false);
  const [selectedPostnatal, setSelectedPostnatal] = useState<any>(null);
  const [showPostnatalDetails, setShowPostnatalDetails] = useState(false);

  type MaternalNote = { id?: string; author: string; date: string; text: string; updatedBy?: string; updatedById?: string; updatedAt?: string };
  const [physicianNotes, setPhysicianNotes] = useState<MaternalNote[]>([]);
  const [treatmentNotes, setTreatmentNotes] = useState<MaternalNote[]>([]);

  // Bed/Ward Admission States
  const [showBedWardModal, setShowBedWardModal] = useState(false);
  const [pendingAdmissionType, setPendingAdmissionType] = useState<'antenatal_observation' | 'delivery' | 'postpartum_observation' | null>(null);
  const [isProcessingAdmission, setIsProcessingAdmission] = useState(false);

  const antenatalAttendances = useMemo(() => attendances.filter(a => a.attendanceType === 'antenatal'), [attendances]);
  const deliveryAttendances = useMemo(() => attendances.filter(a => a.attendanceType === 'delivery'), [attendances]);
  const postnatalAttendances = useMemo(() => attendances.filter(a => a.attendanceType === 'postnatal'), [attendances]);

  const getCurrentAttendances = () => {
    if (activeTab === 'anc') return antenatalAttendances;
    if (activeTab === 'delivery') return deliveryAttendances;
    if (activeTab === 'postnatal') return postnatalAttendances;
    return attendances;
  };

  const selectedPatient = patients.find(p => getEntityId(p) === selectedPatientId)
    || (currentAttendance as any)?.Patient || null;
  const canAddEntries = currentAttendance ? canAddMedicalEntries(currentAttendance) : false;
  // The patients list does not carry the allergies relation, so the encounter's own patient
  // payload is what actually has them. Reading only the list entry would leave the allergy
  // block switched off here without saying so.
  const recordedAllergies = (selectedPatient as any)?.allergies
    || (currentAttendance as any)?.Patient?.allergies
    || (currentAttendance as any)?.patient?.allergies
    || [];
  const hasActiveBooking = currentRecord?.isActive === true && currentRecord?.isCompleted === false;
const attendanceType = currentAttendance?.attendanceType;

// The pregnancy card only makes sense for ANC, delivery and postnatal visits —
// and only shows the "create record" prompt for ANC / delivery, not PNC.
const shouldShowPregnancyCard =
  attendanceType === 'antenatal' ||
  attendanceType === 'delivery' ||
  (attendanceType === 'postnatal' && hasActiveBooking);

// When the card renders but there's no booking, only allow the create prompt
// on ANC / delivery visits.
const shouldOfferCreateRecord =
  !hasActiveBooking &&
  (attendanceType === 'antenatal' || attendanceType === 'delivery');
  
  const diagnosesList = currentAttendance?.AttendanceDiagnosis || [];
  const labTestsList = currentAttendance?.LabTest || [];
  const proceduresList = currentAttendance?.Procedure || [];
  const medicationsList = currentAttendance?.Medication || [];
  const scansList = currentAttendance?.Scan || [];
const prescribedMeds = medicationsList.filter((m: any) => m.status === 'prescribed' || m.status === 'dispensed');
  const dispensedMeds = medicationsList.filter((m: any) => m.status === 'dispensed');
  const requestedScans = scansList.filter((s: any) => s.status === 'requested' || s.status === 'scheduled');
  const completedScans = scansList.filter((s: any) => s.status === 'completed');
  const userTouchedTab = useRef(false);

  const currentAttendanceVisit = useMemo(
    () => currentVisits.find(v => v.attendanceId === selectedAttendanceId),
    [currentVisits, selectedAttendanceId]
  );

  const iptpSummary = useMemo(() => ({
    dose1: currentVisits.filter(v => v.iptpGiven && v.iptpDoseNumber === 1).length,
    dose2: currentVisits.filter(v => v.iptpGiven && v.iptpDoseNumber === 2).length,
    dose3: currentVisits.filter(v => v.iptpGiven && v.iptpDoseNumber === 3).length,
    dose4: currentVisits.filter(v => v.iptpGiven && v.iptpDoseNumber === 4).length,
    dose5: currentVisits.filter(v => v.iptpGiven && v.iptpDoseNumber >= 5).length,
  }), [currentVisits]);

  const ttSummary = useMemo(() => ({
    dose1: currentVisits.filter(v => v.ttGiven && v.ttDoseNumber === 1).length,
    dose2: currentVisits.filter(v => v.ttGiven && v.ttDoseNumber === 2).length,
    dose3: currentVisits.filter(v => v.ttGiven && v.ttDoseNumber === 3).length,
    tt2Plus: currentVisits.filter(v => v.ttGiven && v.ttDoseNumber >= 2).length,
  }), [currentVisits]);

  const getEDDDisplay = () => {
    if (!currentRecord?.edd) return 'N/A';
    const edd = new Date(currentRecord.edd);
    const daysLeft = Math.ceil((edd.getTime() - Date.now()) / 864e5);
    return `${formatDate(edd)} (${daysLeft}d left)`;
  };

  // Reference lists (stock, diagnoses, templates, all patients) are big and only needed when a
  // form opens, so they load AFTER the page is usable, one after another, and only if not loaded yet.
  // Opening this page used to fire 9 big requests at once, which queued and timed out.
  const loadReferenceData = async () => {
    const steps: Array<[boolean, () => Promise<unknown>]> = [
      [patients.length === 0, () => loadPatients()],
      [stockItems.length === 0, () => getStockItems()],
      [diagnoses.length === 0, () => getDiagnoses()],
      [labTestTemplates.length === 0, () => getLabTestTemplates()],
      [procedureTemplates.length === 0, () => getProcedureTemplates()],
      [scanTemplates.length === 0, () => getScanTemplates()],
    ];
    for (const [needed, run] of steps) {
      if (!needed) continue;
      try { await run(); } catch { /* a failed catalog must not break the page */ }
    }
  };

  const loadData = async () => {
    setRefreshing(true);
    try {
      // Only the visit list, and only the current worklist (live visits, 500 rows maximum).
      // Delivery/postnatal records are consumed filtered by the selected visit and are fetched
      // per patient when a patient is picked, so they are not loaded for the whole hospital here.
      await getAttendances({ live: true, limit: 500 });
    } catch (err: any) {
      toastError('Load failed', err.message);
    } finally {
      setRefreshing(false);
      setIsLoading(false);
    }
    void loadReferenceData();
  };

  useEffect(() => { loadData(); }, []);

  useEffect(() => {
    if (!urlAttendanceId) return;
    setSelectedAttendanceId(urlAttendanceId);
    const known = attendances.find(a => a.id === urlAttendanceId || (a as any)._id === urlAttendanceId);
    if (known?.patientId) setSelectedPatientId(known.patientId);
  }, [urlAttendanceId, attendances]);

  useEffect(() => {
    if (!selectedAttendanceId) return;
    let isCurrent = true;
    getAttendance(selectedAttendanceId)
      .then(att => {
        if (!isCurrent || !att) return;
        if (att.patientId) setSelectedPatientId(att.patientId);
        setPhysicianNotes((att as any).physicianNotes || []);
        setTreatmentNotes((att as any).treatmentNotes || []);
      })
      .catch((err: any) => {
        if (isCurrent) {
          addToast({
            type: 'error',
            title: 'Unable to load encounter',
            message: err?.message || 'Please try again.',
          });
        }
      });
    return () => { isCurrent = false; };
  }, [selectedAttendanceId, getAttendance, addToast]);

  useEffect(() => {
    if (!selectedAttendanceId) return;
    getVitalsByAttendance(selectedAttendanceId)
      .then((v: any[]) => {
        const list = Array.isArray(v) ? v : [];
        setAllVitals(list);
        setLatestVitals(list.length ? list[list.length - 1] : null);
      })
      .catch(() => { setAllVitals([]); setLatestVitals(null); });
  }, [selectedAttendanceId]);

useEffect(() => {
  if (!selectedPatientId) {
    setSelectedAttendanceId('');
    setLatestVitals(null);
    return;
  }
  getActiveAntenatalRecordByPatient(selectedPatientId).catch((err) => {
    console.error('Failed to load active antenatal record:', err);
  });
  // The visit dropdown lists this patient's own history, so ask for it (one request)
  // instead of expecting the shared live-worklist to still hold it.
  getAttendances({ patientId: selectedPatientId }).catch(() => {});
  getDeliveryRecords({ patientId: selectedPatientId }).catch(() => {});
  getPostnatalRecords({ patientId: selectedPatientId }).catch(() => {});
}, [selectedPatientId]);

  useEffect(() => {
    if (currentRecord?.id) getANCVisitsByAntenatalRecord(currentRecord.id);
  }, [currentRecord?.id]);

useEffect(() => {
  if (!currentAttendance?.attendanceType) return;
  if (userTouchedTab.current) return;
  const t = currentAttendance.attendanceType;
  if (t === 'antenatal') setActiveTab('anc');
  else if (t === 'delivery') setActiveTab('delivery');
  else if (t === 'postnatal') setActiveTab('postnatal');
  else setActiveTab('clinical');
}, [currentAttendance?.attendanceType, selectedAttendanceId]);

useEffect(() => {
  userTouchedTab.current = false;
}, [selectedAttendanceId]);

  useEffect(() => {
    if (!selectedPatientId) setActiveTab('clinical');
  }, [selectedPatientId]);

  const handleClearSelection = () => { setSelectedPatientId(''); setSelectedAttendanceId(''); };

  const handleDeleteItem = async (type: string, id: string) => {
    if (!selectedAttendanceId) return;
    try {
      const fn: Record<string, () => Promise<void>> = {
        diagnosis: () => removeDiagnosis(selectedAttendanceId, id),
        lab: () => removeLabTest(selectedAttendanceId, id),
        procedure: () => removeProcedure(selectedAttendanceId, id),
        medication: () => removeMedication(selectedAttendanceId, id),
        scan: () => removeScan(selectedAttendanceId, id),
      };
      await fn[type]?.();
      success('Removed', 'Item deleted');
      await getAttendance(selectedAttendanceId);
      await calculateBill(selectedAttendanceId);
    } catch (err: any) { toastError('Delete failed', err.message); }
  };

  const handleEditCurrentVisit = () => {
    if (!currentRecord?.id) { toastError('Error', 'Create a pregnancy record first'); return; }
    if (!currentAttendanceVisit) { toastError('No Visit', 'This attendance has no ANC visit record'); return; }
    setEditingVisit(currentAttendanceVisit);
    setSelectedBookingId(currentRecord.id);
    setShowANCVisitModal(true);
  };

  const handleDeleteDeliveryRecord = async (id: string) => {
    if (!(await confirmDialog({ title: 'Delete delivery record', message: 'Delete this delivery record?', confirmText: 'Delete' }))) return;
    try {
      await deleteDeliveryRecord(id);
      await getDeliveryRecords({ patientId: selectedPatientId });
      success('Deleted', 'Delivery removed');
    } catch (err: any) {
      toastError('Delete failed', err.message);
    }
  };

  const handleRegisterAntenatalBooking = async (data: any) => {
    if (!selectedPatientId || !selectedAttendanceId) {
      toastError('Error', 'Select patient and attendance first');
      return;
    }
    try {
      await registerAntenatalBooking({
        patientId: selectedPatientId,
        attendanceId: selectedAttendanceId,
        gravida: data.gravida,
        para: data.para,
        lmp: data.lmp || new Date().toISOString(),
        riskLevel: data.riskLevel || 'low',
        previousCSection: data.previousCSection === 'true'
      });
      setModalType(null);
      success('Registered', 'Pregnancy record created');
      await getActiveAntenatalRecordByPatient(selectedPatientId);
    } catch (err: any) {
      toastError('Registration failed', err.message);
    }
  };

  const afterModal = async () => {
    setModalType(null);
    if (selectedAttendanceId) { await getAttendance(selectedAttendanceId); await calculateBill(selectedAttendanceId); }
  };

  const openNoteModal = (section: 'clinical' | 'treatment', index: number | null = null) => {
    const notes = section === 'clinical' ? physicianNotes : treatmentNotes;
    setNoteModal({ section, index, text: index === null ? '' : String(notes[index]?.text || '') });
  };

  const handleSaveSectionNote = async () => {
    if (!selectedAttendanceId || !noteModal?.text.trim() || savingNote) return;
    const isClinical = noteModal.section === 'clinical';
    const existingNotes = isClinical ? physicianNotes : treatmentNotes;
    const now = new Date().toISOString();
    const actor = user?.fullName || 'Clinical staff';
    const nextNotes = [...existingNotes];
    if (noteModal.index === null) {
      nextNotes.push({
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        author: actor,
        date: now,
        text: noteModal.text.trim(),
      });
    } else {
      const existing = nextNotes[noteModal.index];
      if (!existing) return;
      nextNotes[noteModal.index] = {
        ...existing,
        text: noteModal.text.trim(),
        updatedBy: actor,
        updatedById: user?.id,
        updatedAt: now,
      };
    }

    setSavingNote(true);
    try {
      await updateAttendance(selectedAttendanceId, {
        [isClinical ? 'physicianNotes' : 'treatmentNotes']: nextNotes,
        updatedById: user?.id,
      });
      if (isClinical) setPhysicianNotes(nextNotes);
      else setTreatmentNotes(nextNotes);
      setNoteModal(null);
      success('Saved', noteModal.index === null ? 'Note added' : 'Note updated');
      await getAttendance(selectedAttendanceId);
    } catch (err: any) {
      toastError('Save failed', err.response?.data?.message || err.message);
    } finally {
      setSavingNote(false);
    }
  };

  // ─── MATERNAL ADMISSION HANDLERS ───────────────────────────────────────────

  const handleAdmitForObservation = () => {
    setPendingAdmissionType('antenatal_observation');
    setShowBedWardModal(true);
  };

  const executeAntenatalAdmission = async (bedId: string, wardId: string, wardName: string, bedNumber: string) => {
    if (!selectedAttendanceId || !currentAttendance || !selectedPatient) return;

    setIsProcessingAdmission(true);
    try {
      await updateBed(bedId, { isOccupied: true, currentPatientId: selectedPatientId });
      await createAdmission({
        attendanceId: selectedAttendanceId,
        admissionType: 'antenatal_observation',
        admissionSource: 'antenatal',
        admissionDate: new Date().toISOString(),
      });
      await updateAttendance(selectedAttendanceId, {
        encounterCategory: 'ipd',
        status: 'admitted',
        admissionType: 'antenatal_observation',
        bedId: bedId,
        wardId: wardId,
        medicalNotes: `${currentAttendance.medicalNotes || ''}\n\n[Antenatal Admission] Admitted for observation/monitoring. Bed: ${bedNumber}, Ward: ${wardName}`,
        updatedById: user?.id
      });
      success('Admitted', `Patient admitted for antenatal observation to Bed ${bedNumber}, ${wardName}`);
      await getAttendance(selectedAttendanceId);
      setShowBedWardModal(false);
      setPendingAdmissionType(null);
    } catch (err: any) {
      toastError('Admission Failed', err.response?.data?.message || err.message);
    } finally {
      setIsProcessingAdmission(false);
    }
  };

  const handleAdmitForDelivery = () => {
    setPendingAdmissionType('delivery');
    setShowBedWardModal(true);
  };

  const executeDeliveryAdmission = async (bedId: string, wardId: string, wardName: string, bedNumber: string) => {
    if (!selectedAttendanceId || !currentAttendance || !selectedPatient) return;

    setIsProcessingAdmission(true);
    try {
      await updateBed(bedId, { isOccupied: true, currentPatientId: selectedPatientId });
      await createAdmission({
        attendanceId: selectedAttendanceId,
        admissionType: 'delivery',
        admissionSource: 'antenatal',
        admissionDate: new Date().toISOString(),
      });
      await updateAttendance(selectedAttendanceId, {
        encounterCategory: 'ipd',
        status: 'admitted',
        admissionType: 'delivery',
        bedId: bedId,
        wardId: wardId,
        attendanceType: 'delivery',
        medicalNotes: `${currentAttendance.medicalNotes || ''}\n\n[Delivery Admission] Patient admitted in active labor. Bed: ${bedNumber}, Ward: ${wardName}`,
        updatedById: user?.id
      });
      success('Admitted', `Patient admitted for delivery to Bed ${bedNumber}, ${wardName}`);
      await getAttendance(selectedAttendanceId);
      setShowBedWardModal(false);
      setPendingAdmissionType(null);
      setActiveTab('delivery');
    } catch (err: any) {
      toastError('Admission Failed', err.response?.data?.message || err.message);
    } finally {
      setIsProcessingAdmission(false);
    }
  };

  const handleAdmitForPostpartum = () => {
    setPendingAdmissionType('postpartum_observation');
    setShowBedWardModal(true);
  };

  const executePostpartumAdmission = async (bedId: string, wardId: string, wardName: string, bedNumber: string) => {
    if (!selectedAttendanceId || !currentAttendance || !selectedPatient) return;

    setIsProcessingAdmission(true);
    try {
      await updateBed(bedId, { isOccupied: true, currentPatientId: selectedPatientId });
      await createAdmission({
        attendanceId: selectedAttendanceId,
        admissionType: 'postpartum_observation',
        admissionSource: 'delivery',
        admissionDate: new Date().toISOString(),
      });
      await updateAttendance(selectedAttendanceId, {
        encounterCategory: 'ipd',
        status: 'admitted',
        admissionType: 'postpartum_observation',
        bedId: bedId,
        wardId: wardId,
        attendanceType: 'postnatal',
        medicalNotes: `${currentAttendance.medicalNotes || ''}\n\n[Postpartum] Patient admitted for postpartum observation (24-72 hours). Bed: ${bedNumber}, Ward: ${wardName}`,
        updatedById: user?.id
      });
      success('Admitted', `Patient admitted for postpartum observation to Bed ${bedNumber}, ${wardName}`);
      await getAttendance(selectedAttendanceId);
      setShowBedWardModal(false);
      setPendingAdmissionType(null);
      setActiveTab('postnatal');
    } catch (err: any) {
      toastError('Admission Failed', err.response?.data?.message || err.message);
    } finally {
      setIsProcessingAdmission(false);
    }
  };

  const getMaternalActionButtons = () => {
    const status = currentAttendance?.status;
    const admissionType = attendanceAdmissionType(currentAttendance);

    if (status === 'admitted') {
      return (
        <span className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${admissionType === 'antenatal_observation' ? 'bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)] border border-[var(--icon-purple-text)]' :
          admissionType === 'delivery' ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] border border-[var(--icon-green-text)]' :
            admissionType === 'postpartum_observation' ? 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] border border-[var(--icon-cyan-text)]' :
              'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] border border-[var(--icon-cyan-text)]'
          }`}>
          <Hospital className="w-3 h-3" />
          {currentAttendance?.attendanceType === 'antenatal' ? 'ANTENATAL OBSERVATION' :
            currentAttendance?.attendanceType === 'delivery' ? 'DELIVERY OBSERVATION' :
              currentAttendance?.attendanceType === 'postnatal' ? 'POSTNATAL OBSERVATION' : 'ADMITTED'}
        </span>
      );
    }

    if (status !== 'discharged' && status !== 'completed' && moduleLicensed('ipd')) {
      if (currentAttendance?.attendanceType === 'antenatal') {
        return <button onClick={handleAdmitForObservation}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)] hover:opacity-90 transition-all">
          <Moon className="w-3.5 h-3.5" /> Antenatal Observation
        </button>;
      }
      if (currentAttendance?.attendanceType === 'delivery') {
        return <button onClick={handleAdmitForDelivery}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] hover:opacity-90 transition-all">
          <Hospital className="w-3.5 h-3.5" /> Delivery Observation
        </button>;
      }
      if (currentAttendance?.attendanceType === 'postnatal') {
        return <button onClick={handleAdmitForPostpartum}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all">
          <Heart className="w-3.5 h-3.5" /> Postnatal Observation
        </button>;
      }
    }

    return null;
  };

  // ── Quick-switch logic ────────────────────────────────────────────────────
  const deliveryForCurrentVisit = useMemo(
    () => deliveries.find((d: any) => d.attendanceId === selectedAttendanceId),
    [deliveries, selectedAttendanceId]
  );
  const postnatalForCurrentVisit = useMemo(
    () => postnatalRecords.find((p: any) => p.attendanceId === selectedAttendanceId),
    [postnatalRecords, selectedAttendanceId]
  );

  const showRecordQuickSwitch =
    !!selectedAttendanceId &&
    (currentAttendance?.attendanceType === 'antenatal' ||
      (currentAttendance?.attendanceType === 'delivery' && !deliveryForCurrentVisit)) &&
    currentAttendance?.status !== 'discharged' &&
    currentAttendance?.status !== 'completed';

  const handleRecordForCurrentAttendance = () => {
    if (currentAttendance?.attendanceType === 'antenatal') {
      if (hasActiveBooking && currentRecord?.id) {
        setEditingVisit(null);
        setSelectedBookingId(currentRecord.id);
        setShowANCVisitModal(true);
      } else {
        setModalType('anc_booking');
      }
      setActiveTab('anc');
      return;
    }
    if (currentAttendance?.attendanceType === 'delivery') {
      setEditingDelivery(null);
      setShowDeliveryModal(true);
      setActiveTab('delivery');
    }
  };

  const handleAddANCVisit = () => {
    if (!hasActiveBooking || !currentRecord?.id) {
      setModalType('anc_booking');
      return;
    }
    setEditingVisit(null);
    setSelectedBookingId(currentRecord.id);
    setShowANCVisitModal(true);
  };

  const showPostnatalQuickSwitch =
    !!selectedAttendanceId &&
    (currentAttendance?.attendanceType === 'delivery' || currentAttendance?.attendanceType === 'postnatal') &&
    !!deliveryForCurrentVisit &&
    !postnatalForCurrentVisit &&
    currentAttendance?.status !== 'discharged' &&
    currentAttendance?.status !== 'completed';

  const goToPostnatalTab = () => {
    setActiveTab('postnatal');
    setEditingPostnatal(null);
    setShowPostnatalModal(true);
  };

  if (isLoading) return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="text-center">
        <div className="w-10 h-10 border-2 border-[var(--icon-cyan-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm text-[var(--text-secondary)]">Loading Maternal Health…</p>
      </div>
    </div>
  );

  const tabs = [
    { key: 'clinical' as TabKey, label: 'Clinical', icon: <Stethoscope className="w-3.5 h-3.5" />, count: diagnosesList.length + labTestsList.length + medicationsList.length, always: true },
    ...(currentAttendance?.attendanceType === 'antenatal'
      ? [{ key: 'anc' as TabKey, label: 'ANC Visits', icon: <Baby className="w-3.5 h-3.5" />, count: currentVisits.length, always: false }]
      : []),
    ...(currentAttendance?.attendanceType === 'delivery'
      ? [{ key: 'delivery' as TabKey, label: 'Delivery', icon: <Hospital className="w-3.5 h-3.5" />, count: deliveries.filter((d: any) => d.attendanceId === selectedAttendanceId).length, always: false }]
      : []),
    ...(currentAttendance?.attendanceType === 'postnatal'
      ? [{ key: 'postnatal' as TabKey, label: 'Postnatal', icon: <Heart className="w-3.5 h-3.5" />, count: postnatalRecords.filter((p: any) => p.attendanceId === selectedAttendanceId).length, always: false }]
      : []),
    { key: 'vitals' as TabKey, label: 'Vitals', icon: <Activity className="w-3.5 h-3.5" />, count: undefined, always: true },
  ];

  // Delivery, ANC and postnatal visits open on their own tab, and that tab used to be the only
  // thing on it — so a diagnosis recorded during a delivery was saved but nowhere to be seen,
  // and staff added it a second time. The card therefore renders on every clinical tab.
  const diagnosisCard = (
    <SectionCard
      icon={<Stethoscope className="w-4 h-4 text-[var(--icon-cyan-text)]" />}
      title="Diagnosis (ICD-10)" count={diagnosesList.length}
      action={canAddEntries && <AddBtn onClick={() => setModalType('diagnosis')} label="Add" />}
    >
      {diagnosesList.length === 0 ? <EmptySlate icon={<Stethoscope className="w-9 h-9" />} label="No diagnoses added" /> : (
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
            <tr><TH>Diagnosis</TH><TH>ICD-10</TH><TH>Type</TH><TH>By</TH><TH>Date</TH><TH></TH></tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-color)]">
            {diagnosesList.map((item: any) => {
              const t = item.diagnosisType || (item.primary ? 'primary' : 'additional');
              const cfg: Record<string, { label: string; cls: string }> = {
                provisional: { label: 'Provisional', cls: 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]' },
                primary: { label: 'Primary', cls: 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' },
                additional: { label: 'Additional', cls: 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]' },
              };
              const c = cfg[t] ?? cfg.additional;
              return (
                <tr key={item.id} className="hover:bg-[var(--bg-main)] transition-colors">
                  <TDp>{item.Diagnosis?.name || '—'}</TDp>
                  <TD className="font-mono">{item.Diagnosis?.icdCode || '—'}</TD>
                  <TD><span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${c.cls}`}>{c.label}</span></TD>
                  <TD>{item.createdBy?.fullName || '—'}</TD>
                  <TD>{formatDate(item.createdAt)}</TD>
                  <TD>{canAddEntries && <DelBtn onClick={() => handleDeleteItem('diagnosis', item.id)} />}</TD>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </SectionCard>
  );

  const paymentLabel = currentAttendance?.paymentMode === 'nhis' ? 'NHIS'
    : currentAttendance?.paymentMode === 'private_insurance' ? 'PRIVATE INS.'
      : 'CASH';

  return (
    <div className="space-y-3 p-2 sm:p-3">

      {/* ── PAGE HEADER ───────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <button onClick={goBack}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)]
              text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all text-xs font-medium">
            <ChevronLeft className="w-3.5 h-3.5" /> Back
          </button>
          <div className="h-5 w-px bg-[var(--border-color)]" />
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--icon-cyan-bg)] flex items-center justify-center">
              <Baby className="w-4 h-4 text-[var(--icon-cyan-text)]" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[var(--text-primary)] leading-tight">Maternal Health</h1>
              <p className="text-[10px] text-[var(--text-tertiary)] leading-tight">Antenatal · Delivery · Postnatal</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={loadData} disabled={refreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)]
              text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all text-xs font-medium disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* ── PATIENT SELECTOR ──────────────────────────────────────────────── */}
      <PatientAttendanceSelector
        patients={patients} attendances={getCurrentAttendances()}
        selectedPatientId={selectedPatientId} selectedAttendanceId={selectedAttendanceId}
        onPatientSelect={setSelectedPatientId} onAttendanceSelect={setSelectedAttendanceId}
        onClearSelection={handleClearSelection}
        placeholder={activeTab === 'anc' ? 'Select antenatal visit…' : activeTab === 'delivery' ? 'Select delivery visit…' : activeTab === 'postnatal' ? 'Select postnatal visit…' : 'Select visit…'}
      />

      {/* ── PATIENT BANNER ────────────────────────────────────────────────── */}
      {selectedPatient && selectedAttendanceId && currentAttendance && (
        <PatientVisitHeader
          patient={selectedPatient}
          attendance={currentAttendance}
          accent="cyan"
          fields={[
            { label: 'Payment', value: paymentLabel },
            { label: 'Balance', value: `GHS ${(currentAttendance.outstandingBalance || 0).toFixed(2)}` },
          ]}
          aside={getMaternalActionButtons()}
        />
      )}

      {/* Patient safety and history panels directly below the shared visit header,
          matching the Medical Entries consultation layout. */}
      {selectedPatient && (
        <div className="flex flex-wrap items-stretch gap-2 bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-4"
          style={{ boxShadow: 'var(--shadow-sm)' }}>
          <AllergyBanner
            patientId={selectedPatientId}
            allergies={recordedAllergies}
            allergyReviewStatus={(currentAttendance as any)?.allergyReviewStatus}
            className="min-w-0 flex-1 basis-[320px]"
          />
          {(
            (selectedPatient as any)?.medicalHistories?.length > 0 ||
            (selectedPatient as any)?.surgicalHistories?.length > 0 ||
            (selectedPatient as any)?.familyHistories?.length > 0 ||
            (selectedPatient as any)?.additionalInfo?.bloodType
          ) && (
            <div className="min-w-0 flex-1 basis-[320px] rounded-lg border px-4 py-3"
              style={{ borderColor: 'var(--border-color)', background: 'var(--bg-main)' }}>
              <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <AlertTriangle className="h-3.5 w-3.5 text-[var(--icon-yellow-text)]" />
                Medical history
              </h3>
              <div className="flex flex-wrap gap-2">
                {(selectedPatient as any)?.additionalInfo?.bloodType && (
                  <span className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                    Blood type: <strong className="text-[var(--text-primary)]">{(selectedPatient as any).additionalInfo.bloodType}</strong>
                  </span>
                )}
                {(selectedPatient as any)?.medicalHistories?.map((history: any) => (
                  <span key={history.id || history.condition} className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                    Condition: <strong className="text-[var(--text-primary)]">{history.condition}</strong>
                    {history.notes ? ` — ${history.notes}` : ''}
                  </span>
                ))}
                {(selectedPatient as any)?.surgicalHistories?.map((history: any) => (
                  <span key={history.id || history.procedure} className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                    Surgery: <strong className="text-[var(--text-primary)]">{history.procedure}</strong>
                    {history.surgeryDate ? ` (${formatDate(history.surgeryDate)})` : ''}
                  </span>
                ))}
                {(selectedPatient as any)?.familyHistories?.map((history: any) => (
                  <span key={history.id || `${history.relation}-${history.condition}`} className="rounded-md bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                    Family: <strong className="text-[var(--text-primary)]">{history.relation}</strong>
                    {` — ${history.condition}`}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── VITALS STRIP (always visible, matching MedicalEntries) ────────── */}
      {currentAttendance && (
        <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] px-5 py-3"
          style={{ boxShadow: 'var(--shadow-sm)' }}>
          {latestVitals ? (
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
              {[
                { icon: <Gauge className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />, value: latestVitals.bloodPressure || '—', label: 'BP' },
                { icon: <Thermometer className="w-3.5 h-3.5 text-[var(--icon-orange-text)]" />, value: latestVitals.temperature ? `${latestVitals.temperature}°` : '—', label: 'Temp' },
                { icon: <Heart className="w-3.5 h-3.5 text-[var(--icon-red-text)]" />, value: latestVitals.pulse || '—', label: 'Pulse' },
                { icon: <Wind className="w-3.5 h-3.5 text-teal-500" />, value: latestVitals.respiration || '—', label: 'Resp' },
                { icon: <Droplets className="w-3.5 h-3.5 text-sky-500" />, value: latestVitals.spo2 ? `${latestVitals.spo2}%` : '—', label: 'SpO₂' },
                { icon: <Weight className="w-3.5 h-3.5 text-[var(--icon-yellow-text)]" />, value: latestVitals.weight ? `${latestVitals.weight}kg` : '—', label: 'Weight' },
                { icon: <Ruler className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />, value: latestVitals.height ? `${latestVitals.height}cm` : '—', label: 'Height' },
                { icon: <Activity className="w-3.5 h-3.5 text-violet-500" />, value: latestVitals.bmi || '—', label: 'BMI' },
                { icon: <Activity className="w-3.5 h-3.5 text-[var(--icon-indigo-text)]" />, value: latestVitals.muac || '—', label: 'MUAC' },
              ].map((v, i) => (
                <div key={i} className="flex flex-col items-center gap-0.5">
                  {v.icon}
                  <span className="text-xs font-bold leading-tight text-[var(--text-primary)]">{v.value}</span>
                  <span className="text-[9px] text-[var(--text-tertiary)] leading-tight">{v.label}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-[var(--text-tertiary)]">
              <Activity className="w-3.5 h-3.5" /> No vitals recorded for this visit yet
            </div>
          )}
        </div>
      )}

      {/* ── MAIN CONTENT ──────────────────────────────────────────────────── */}
      {selectedAttendanceId && currentAttendance ? (
        <div className="flex gap-4 items-start">

          {/* LEFT */}
          <div className="flex-1 min-w-0 space-y-4">

            {/* Current Pregnancy card (full width, above tabs) */}
            {selectedPatient && shouldShowPregnancyCard && (
  <SectionCard
    icon={<Baby className="w-4 h-4 text-[var(--icon-cyan-text)]" />}
    title="Current Pregnancy"
    count={hasActiveBooking ? 1 : 0}
    countCls="bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"
    action={hasActiveBooking
      ? <RiskBadge risk={currentRecord?.riskLevel || 'low'} />
      : undefined}
    maxH="max-h-none"
  >
                {hasActiveBooking ? (
                  <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Left: pregnancy summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {[
                        { l: 'Gravida / Para', v: `${currentRecord?.gravida ?? 0} / ${currentRecord?.para ?? 0}` },
                        { l: 'Gestation', v: currentRecord?.gestationalAgeWeeks ? `${currentRecord.gestationalAgeWeeks} wks` : 'N/A' },
                        { l: 'LMP', v: currentRecord?.lmp ? formatDate(currentRecord.lmp) : 'N/A' },
                        { l: 'EDD', v: getEDDDisplay() },
                        { l: 'Blood Group', v: currentRecord?.bloodGroup || 'Not recorded' },
                        { l: 'Prev. C-Section', v: currentRecord?.previousCSection ? 'Yes' : 'No' },
                      ].map((r, i) => (
                        <div key={i} className="bg-[var(--bg-main)] rounded-lg p-2.5 border border-[var(--border-color)]">
                          <p className="text-[10px] text-[var(--text-tertiary)]">{r.l}</p>
                          <p className="text-xs font-semibold text-[var(--text-primary)] mt-0.5">{r.v}</p>
                        </div>
                      ))}
                    </div>

                    {/* Right: last visit + IPTp/TT pills */}
                    <div className="space-y-3">
                      {currentVisits.length > 0 && (() => {
                        const last = currentVisits[currentVisits.length - 1];
                        return (
                          <div className="bg-[var(--bg-main)] rounded-lg p-3 border border-[var(--border-color)]">
                            <p className="text-[10px] font-bold text-[var(--icon-cyan-text)] uppercase tracking-wider mb-2">
                              Last Visit (#{last.visitNumber}, {formatDate(last.visitDate)})
                            </p>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                              <div><span className="text-[var(--text-tertiary)]">Weight:</span> <span className="font-semibold text-[var(--text-primary)]">{last.weight ? `${last.weight}kg` : '—'}</span></div>
                              <div><span className="text-[var(--text-tertiary)]">BP:</span> <span className="font-semibold text-[var(--text-primary)]">{visitBP(last)}</span></div>
                              <div><span className="text-[var(--text-tertiary)]">FHR:</span> <span className="font-semibold text-[var(--text-primary)]">{last.fetalHeartRate || '—'}</span></div>
                              <div><span className="text-[var(--text-tertiary)]">G/P:</span> <span className="font-semibold text-[var(--text-primary)]">{last.gravida ?? '—'}/{last.para ?? '—'}</span></div>
                            </div>
                            {last.dangerSignsPresent && (
                              <div className="mt-2 px-2 py-1 rounded-lg text-[10px] font-bold bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]">
                                ⚠ Danger signs recorded
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="bg-[var(--icon-cyan-bg)] rounded-lg p-3 border border-[var(--icon-cyan-text)]/20">
                          <div className="flex items-center gap-1.5 mb-2">
                            <Syringe className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" />
                            <span className="text-[10px] font-bold text-[var(--icon-cyan-text)] uppercase tracking-wider">IPTp</span>
                          </div>
                          <div className="flex items-center gap-2">
                            {(['dose1', 'dose2', 'dose3', 'dose4', 'dose5'] as const).map((k, i) => (
                              <div key={k} className="text-center">
                                <p className="text-xs font-bold text-[var(--icon-cyan-text)]">{iptpSummary[k]}</p>
                                <p className="text-[9px] text-[var(--text-secondary)]">D{i + 1}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="bg-[var(--icon-purple-bg)] rounded-lg p-3 border border-[var(--icon-purple-text)]/20">
                          <div className="flex items-center gap-1.5 mb-2">
                            <Shield className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />
                            <span className="text-[10px] font-bold text-[var(--icon-purple-text)] uppercase tracking-wider">TT</span>
                          </div>
                          <div className="flex items-center gap-2">
                            {(['dose1', 'dose2', 'dose3'] as const).map((k, i) => (
                              <div key={k} className="text-center">
                                <p className="text-xs font-bold text-[var(--icon-purple-text)]">{ttSummary[k]}</p>
                                <p className="text-[9px] text-[var(--text-secondary)]">D{i + 1}</p>
                              </div>
                            ))}
                            <div className="text-center ml-2 pl-2 border-l border-[var(--border-color)]">
                              <p className="text-xs font-bold text-[var(--icon-green-text)]">{ttSummary.tt2Plus}</p>
                              <p className="text-[9px] text-[var(--text-secondary)]">TT2+</p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : shouldOfferCreateRecord ? (
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border border-[var(--icon-yellow-text)] bg-[var(--icon-yellow-bg)] flex-wrap">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-[var(--icon-yellow-text)] flex-shrink-0" />
                        <span className="text-xs font-medium text-[var(--icon-yellow-text)]">
                          No active pregnancy record. Create one to track ANC data.
                        </span>
                      </div>
                      <button
                        onClick={() => setModalType('anc_booking')}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-yellow-text)] text-[var(--icon-yellow-on-text)] hover:opacity-90 transition-all"
                      >
                        <Plus className="w-3 h-3" /> Create Record
                      </button>
                    </div>
                  </div>
                ) : (
                  <EmptySlate
                    icon={<Baby className="w-9 h-9" />}
                    label="No pregnancy record on file"
                  />
                )}
              </SectionCard>
            )}

            {/* Tab bar + quick-switch pills */}
            <div className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] px-1 overflow-x-auto">
                <div className="flex">
                  {tabs.map(tab => {
                    const isActive = activeTab === tab.key;
                    return (
                      <button key={tab.key} onClick={() => { userTouchedTab.current = true; setActiveTab(tab.key); }} 
                        className={`flex items-center gap-1.5 px-4 py-3 text-[11px] font-semibold border-b-2 whitespace-nowrap transition-all ${isActive
                          ? 'border-[var(--icon-cyan-text)] text-[var(--icon-cyan-text)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--icon-cyan-text)]'
                          }`}>
                        {tab.icon}{tab.label}
                        {tab.count !== undefined && tab.count > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[var(--bg-main)] text-[var(--text-tertiary)]">{tab.count}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5 pr-2 shrink-0">
                  {showRecordQuickSwitch && (
                    <button onClick={handleRecordForCurrentAttendance}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold
                        bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all whitespace-nowrap">
                      {currentAttendance?.attendanceType === 'antenatal'
                        ? <><Baby className="w-3 h-3" /> Record ANC Visit</>
                        : <><Hospital className="w-3 h-3" /> Record Delivery</>}
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  {showPostnatalQuickSwitch && activeTab !== 'postnatal' && (
                    <button onClick={goToPostnatalTab}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold
                        bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all whitespace-nowrap">
                      <Heart className="w-3 h-3" /> Record Postnatal <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* ── CLINICAL TAB ── */}
              {activeTab === 'clinical' && (
                <div className="p-4 space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {diagnosisCard}

                    <SectionCard icon={<Scissors className="w-4 h-4 text-[var(--icon-orange-text)]" />} title="Procedures"
                      count={proceduresList.length} countCls="bg-[var(--icon-orange-bg)] text-[var(--icon-orange-text)]"
                      action={canAddEntries && <AddBtn onClick={() => setModalType('procedure')} label="Schedule" />}>
                      {proceduresList.length === 0 ? <EmptySlate icon={<Scissors className="w-8 h-8" />} label="No procedures scheduled" /> : (
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                            <tr><TH>Procedure</TH><TH>Scheduled</TH><TH>Status</TH><TH>By</TH><TH></TH></tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-color)]">
                            {proceduresList.map((p: any) => (
                              <tr key={p.id} className="hover:bg-[var(--bg-main)] transition-colors">
                                <TDp>{p.ServiceCatalog?.name || p.name}</TDp>
                                <TD>{p.scheduledDate ? new Date(p.scheduledDate).toLocaleString() : '—'}</TD>
                                <TD><StatusBadge status={p.status} /></TD>
                                <TD>{p.requestedBy || '—'}</TD>
                                <TD>{canAddEntries && p.status === 'scheduled' && <DelBtn onClick={() => handleDeleteItem('procedure', p.id)} />}</TD>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </SectionCard>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <SectionCard icon={<FlaskConical className="w-4 h-4 text-[var(--icon-purple-text)]" />} title="Investigations"
                      count={labTestsList.length} countCls="bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)]"
                      action={canAddEntries && <AddBtn onClick={() => setModalType('lab')} label="Request" />} maxH="max-h-80">
                      {labTestsList.length === 0 ? <EmptySlate icon={<FlaskConical className="w-8 h-8" />} label="No lab tests requested" /> : (
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                            <tr><TH>Test</TH><TH>Priority</TH><TH>Status</TH><TH>Date</TH><TH></TH></tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-color)]">
                            {labTestsList.map((t: any) => (
                              <tr key={t.id} className="hover:bg-[var(--bg-main)] transition-colors">
                                <TDp>{t.ServiceCatalog?.name || t.name}</TDp>
                                <TD><span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${t.priority === 'stat' ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]'
                                  : t.priority === 'urgent' ? 'bg-[var(--icon-orange-bg)] text-[var(--icon-orange-text)]'
                                    : 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]'}`}>{t.priority || 'routine'}</span></TD>
                                <TD><StatusBadge status={t.status} /></TD>
                                <TD>{t.requestedAt ? formatDate(t.requestedAt) : t.createdAt ? formatDate(t.createdAt) : '—'}</TD>
                                <TD>{canAddEntries && t.status === 'requested' && <DelBtn onClick={() => handleDeleteItem('lab', t.id)} />}</TD>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </SectionCard>

                    <SectionCard icon={<CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" />} title="Investigation Results"
                      count={labTestsList.filter((t: any) => t.status === 'completed').length}
                      countCls="bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]" maxH="max-h-80">
                      {labTestsList.filter((t: any) => t.status === 'completed').length === 0
                        ? <EmptySlate icon={<FlaskConical className="w-8 h-8" />} label="No results yet" />
                        : (
                          <table className="w-full text-xs">
                            <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                              <tr><TH>Test</TH><TH>Result</TH><TH>Flag</TH><TH>Date</TH></tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-color)]">
                              {labTestsList.filter((t: any) => t.status === 'completed').map((test: any) => {
                                const val = typeof test.result === 'object' ? (test.result?.value ?? '—') : (test.result ?? '—');
                                const abn = test.abnormal || String(val).toLowerCase() === 'positive';
                                const flag = String(val).toLowerCase() === 'positive' ? 'POS' : String(val).toLowerCase() === 'negative' ? 'NEG' : abn ? 'ABN' : 'NL';
                                const flagCls = flag === 'POS' || abn ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]' : 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]';
                                return (
                                  <tr key={test.id} className="hover:bg-[var(--bg-main)] transition-colors">
                                    <TDp>{test.ServiceCatalog?.name || test.name}</TDp>
                                    <TD className={`font-mono ${abn ? 'font-bold text-[var(--icon-red-text)]' : ''}`}>{String(val)}</TD>
                                    <TD><span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${flagCls}`}>{flag}</span></TD>
                                    <TD>{test.completedAt ? formatDate(test.completedAt) : '—'}</TD>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                    </SectionCard>
                  </div>

{/* ── MEDICATIONS: Prescribed | Dispensed ─────────────────────── */}
<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
  {/* Prescribed */}
  <SectionCard
    icon={<Pill className="w-4 h-4 text-[var(--icon-green-text)]" />}
    title="Prescribed"
    count={prescribedMeds.length}
    countCls="bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]"
    action={canAddEntries && <AddBtn onClick={() => setModalType('medication')} label="Prescribe" />}
  >
    {prescribedMeds.length === 0 ? (
      <EmptySlate icon={<Pill className="w-8 h-8" />} label="No medications prescribed" />
    ) : (
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
          <tr>
            <TH>Medication</TH>
            <TH>Dosage</TH>
            <TH>Freq.</TH>
            <TH>Duration</TH>
            <TH className="text-right">Qty</TH>
            <TH></TH>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-color)]">
          {prescribedMeds.map((m: any) => (
            <tr key={m.id} className="hover:bg-[var(--bg-main)] transition-colors">
              <TDp>{m.name}</TDp>
              <TD>{m.dosage || '—'}</TD>
              <TD>{normalizePrescriptionFrequency(m.frequency) || '—'}</TD>
              <TD>{normalizePrescriptionDuration(m.duration) || '—'}</TD>
              <TD className="text-right font-semibold text-[var(--text-primary)]">
                {m.quantity ?? '—'}
              </TD>
              <TD>
                {canAddEntries && (
                  <DelBtn onClick={() => handleDeleteItem('medication', m.id)} />
                )}
              </TD>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </SectionCard>

  {/* Dispensed */}
  <SectionCard
    icon={<CheckCircle className="w-4 h-4 text-[var(--icon-cyan-text)]" />}
    title="Dispensed"
    count={dispensedMeds.length}
    countCls="bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"
  >
    {dispensedMeds.length === 0 ? (
      <EmptySlate icon={<CheckCircle className="w-8 h-8" />} label="No medications dispensed yet" />
    ) : (
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
          <tr>
            <TH>Medication</TH>
            <TH>Dosage</TH>
            <TH>Freq.</TH>
            <TH className="text-right">Qty</TH>
            <TH className="text-right">Total</TH>
            <TH>Date</TH>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-color)]">
          {dispensedMeds.map((m: any) => (
            <tr key={m.id} className="hover:bg-[var(--bg-main)] transition-colors">
              <TDp>{m.name}</TDp>
              <TD>{m.dosage || '—'}</TD>
              <TD>{m.frequency || '—'}</TD>
              <TD className="text-right font-semibold text-[var(--text-primary)]">
                {m.quantity ?? '—'}
              </TD>
              <TD className="text-right">
                GHS {((m.dispensedUnitCost ?? m.unitCost ?? 0) * (m.quantity || 0)).toFixed(2)}
              </TD>
              <TD>
                {m.dispensedAt ? formatDate(m.dispensedAt) : '—'}
              </TD>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </SectionCard>
</div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <SectionCard icon={<Scan className="w-4 h-4 text-[var(--icon-purple-text)]" />} title="Scans Requested"
                      count={requestedScans.length} countCls="bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)]"
                      action={canAddEntries && <AddBtn onClick={() => setModalType('scan')} label="Request" />}>
                      {requestedScans.length === 0 ? <EmptySlate icon={<Scan className="w-8 h-8" />} label="No scans requested" /> : (
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                            <tr><TH>Study</TH><TH>Body Part</TH><TH>Status</TH><TH>Date</TH><TH></TH></tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-color)]">
                            {requestedScans.map((s: any) => (
                              <tr key={s.id} className="hover:bg-[var(--bg-main)] transition-colors">
                                <TDp>{getScanDisplayName(s)}<p className="text-[10px] text-[var(--text-tertiary)]">{humanScanModality(s)}</p></TDp><TD>{s.bodyPart || '—'}</TD>
                                <TD><StatusBadge status={s.status} /></TD>
                                <TD>{formatDate(s.requestedAt)}</TD>
                                <TD>{canAddEntries && (s.status === 'requested' || s.status === 'scheduled') && <DelBtn onClick={() => handleDeleteItem('scan', s.id)} />}</TD>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </SectionCard>

                    <SectionCard icon={<CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" />} title="Scan Results"
                      count={completedScans.length} countCls="bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]">
                      {completedScans.length === 0 ? <EmptySlate icon={<Scan className="w-8 h-8" />} label="No scan results yet" /> : (
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                            <tr><TH>Study</TH><TH>Findings</TH><TH>Completed</TH></tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-color)]">
                            {completedScans.map((s: any) => (
                              <tr key={s.id} className="hover:bg-[var(--bg-main)] transition-colors">
                                <TDp>{getScanDisplayName(s)}{s.bodyPart && <p className="text-[10px] text-[var(--text-tertiary)]">{s.bodyPart}</p>}<p className="text-[10px] text-[var(--text-tertiary)]">{humanScanModality(s)}</p></TDp>
                                <TD className="max-w-[160px] truncate">{s.findings || '—'}</TD>
                                <TD>{s.completedAt ? formatDate(s.completedAt) : '—'}</TD>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </SectionCard>
                  </div>
                </div>
              )}

              {/* ── ANC TAB ── */}
              {activeTab === 'anc' && (
                <div className="p-4 space-y-4">
                  {hasActiveBooking && (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                      {[
                        { icon: <Baby className="w-4 h-4 text-[var(--icon-cyan-text)]" />, label: 'G/P', value: `${currentRecord?.gravida || 0}/${currentRecord?.para || 0}` },
                        { icon: <Calendar className="w-4 h-4 text-[var(--icon-purple-text)]" />, label: 'Weeks', value: currentRecord?.gestationalAgeWeeks || '?' },
                        { icon: <Heart className="w-4 h-4 text-[var(--icon-red-text)]" />, label: 'FHR (bpm)', value: currentVisits[currentVisits.length - 1]?.fetalHeartRate || '—' },
                        { icon: <Ruler className="w-4 h-4 text-[var(--icon-cyan-text)]" />, label: 'Fundal Ht', value: currentVisits[currentVisits.length - 1]?.fundalHeight ? `${currentVisits[currentVisits.length - 1].fundalHeight}cm` : '—' },
                        { icon: <TrendingUp className="w-4 h-4 text-[var(--icon-green-text)]" />, label: 'Visits', value: currentVisits.length },
                        { icon: <Shield className="w-4 h-4 text-[var(--icon-cyan-text)]" />, label: 'TT2+', value: ttSummary.tt2Plus },
                      ].map((s, i) => (
                        <div key={i} className="bg-[var(--bg-main)] rounded-xl p-3 border border-[var(--border-color)] text-center">
                          <div className="flex justify-center mb-1">{s.icon}</div>
                          <p className="text-sm font-bold text-[var(--text-primary)]">{s.value}</p>
                          <p className="text-[10px] text-[var(--text-tertiary)]">{s.label}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <SectionCard
                    icon={<Baby className="w-4 h-4 text-[var(--icon-cyan-text)]" />}
                    title={`ANC Visit History (${currentVisits.length})`}
                    action={canAddEntries && (
                      <div className="flex items-center gap-1.5">
                        {hasActiveBooking && currentAttendanceVisit && (
                          <button onClick={handleEditCurrentVisit}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold
                              bg-[var(--bg-main)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--icon-cyan-text)] transition-all">
                            <Edit className="w-3 h-3" /> Edit Visit
                          </button>
                        )}
                        <AddBtn onClick={handleAddANCVisit} label={hasActiveBooking ? 'Add Visit' : 'Create Record'} />
                      </div>
                    )}
                    maxH="max-h-none"
                  >
                    {currentVisits.length === 0
                      ? <EmptySlate icon={<Baby className="w-9 h-9" />} label="No ANC visits recorded yet"
                          action={canAddEntries ? <AddBtn onClick={handleAddANCVisit} label={hasActiveBooking ? 'Record First ANC Visit' : 'Create Pregnancy Record'} /> : undefined} />
                      : (
                        <div className="divide-y divide-[var(--border-color)]">
                          {currentVisits.map((v: any) => {
                            const isCurrent = v.attendanceId === selectedAttendanceId;
                            const danger = !!v.dangerSignsPresent;
                            return (
                              <div key={v.id} className={`relative px-4 py-3 hover:bg-[var(--bg-main)] transition-colors ${isCurrent ? 'bg-[var(--icon-cyan-bg)]/20' : ''}`}>
                                {danger && <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-[var(--icon-red-text)] opacity-70" />}

                                <div className="flex items-start justify-between gap-3 mb-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-xs font-bold text-[var(--text-primary)]">Visit #{v.visitNumber}</span>
                                    <span className="text-[11px] text-[var(--text-tertiary)]">·</span>
                                    <span className="text-[11px] text-[var(--text-secondary)]">{formatDate(v.visitDate)}</span>
                                    {isCurrent && <span className="text-[9px] font-bold text-[var(--icon-cyan-text)]">(now)</span>}
                                  </div>
                                  <div className="flex gap-0.5 shrink-0">
                                    <button onClick={() => { setSelectedVisit(v); setShowVisitDetails(true); }} className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Eye className="w-3.5 h-3.5" /></button>
                                    <button onClick={() => { setEditingVisit(v); setSelectedBookingId(currentRecord?.id || ''); setShowANCVisitModal(true); }} className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Edit className="w-3.5 h-3.5" /></button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                                  <Col label="GA"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.gestationalAgeWeeks ? `${v.gestationalAgeWeeks}wks` : '—'}</p></Col>
                                  <Col label="G/P"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.gravida != null || v.para != null ? `${v.gravida ?? '?'}/${v.para ?? '?'}` : '—'}</p></Col>
                                  <Col label="Weight"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.weight ? `${v.weight}kg` : '—'}</p></Col>
                                  <Col label="BP"><p className="text-xs font-semibold text-[var(--text-primary)]">{visitBP(v)}</p></Col>
                                  <Col label="FHR"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.fetalHeartRate || '—'}</p></Col>
                                  <Col label="Fundal"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.fundalHeight ? `${v.fundalHeight}cm` : '—'}</p></Col>
                                  <Col label="IPTp"><p className="text-xs font-semibold text-[var(--icon-cyan-text)]">{v.iptpGiven ? `D${v.iptpDoseNumber}` : '—'}</p></Col>
                                  <Col label="TT"><p className="text-xs font-semibold text-[var(--icon-purple-text)]">{v.ttGiven ? `D${v.ttDoseNumber}` : '—'}</p></Col>
                                  <Col label="ITN"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.itnGiven ? '✓' : '—'}</p></Col>
                                  <Col label="Malaria"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.malariaTestDone ? (v.malariaTestResult || 'Done') : '—'}</p></Col>
                                  <Col label="Danger"><p className={`text-xs font-semibold ${danger ? 'text-[var(--icon-red-text)]' : 'text-[var(--text-primary)]'}`}>{danger ? 'Yes' : '—'}</p></Col>
                                  <Col label="Referral"><p className="text-xs font-semibold text-[var(--text-primary)]">{v.referralMade ? 'Yes' : '—'}</p></Col>
                                </div>

                                {danger && v.dangerSignsList?.length > 0 && (
                                  <div className="mt-2 px-2 py-1 rounded-lg text-[10px] font-semibold bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]">
                                    ⚠ {v.dangerSignsList.join(', ')}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                  </SectionCard>

                  {currentVisits.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {[
                        {
                          icon: <AlertTriangle className="w-4 h-4 text-[var(--icon-yellow-text)]" />, title: 'Malaria in Pregnancy', rows: [
                            { l: 'Tested', v: currentVisits.filter((v: any) => v.malariaTestDone).length },
                            { l: 'Positive', v: currentVisits.filter((v: any) => v.malariaTestResult === 'Positive').length, danger: true },
                            { l: 'Treated', v: currentVisits.filter((v: any) => v.malariaTreatmentGiven).length },
                          ]
                        },
                        {
                          icon: <AlertCircle className="w-4 h-4 text-[var(--icon-orange-text)]" />, title: 'Danger Signs & Referrals', rows: [
                            { l: 'Danger Signs', v: currentVisits.filter((v: any) => v.dangerSignsPresent).length, danger: true },
                            { l: 'Referrals', v: currentVisits.filter((v: any) => v.referralMade).length },
                          ]
                        },
                      ].map(card => (
                        <div key={card.title} className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] overflow-hidden">
                          <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                            {card.icon}
                            <span className="text-xs font-semibold text-[var(--text-primary)]">{card.title}</span>
                          </div>
                          <div className="p-4 space-y-2">
                            {card.rows.map(r => (
                              <div key={r.l} className="flex items-center justify-between text-xs">
                                <span className="text-[var(--text-secondary)]">{r.l}</span>
                                <span className={`font-bold ${(r as any).danger && r.v > 0 ? 'text-[var(--icon-red-text)]' : 'text-[var(--text-primary)]'}`}>{r.v}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {diagnosisCard}
                </div>
              )}

              {/* ── DELIVERY TAB ── */}
              {activeTab === 'delivery' && (
                <div className="p-4 space-y-4">
                  {deliveryForCurrentVisit && !postnatalForCurrentVisit && (
                    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--icon-cyan-text)] bg-[var(--icon-cyan-bg)] flex-wrap">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="w-4 h-4 text-[var(--icon-cyan-text)] flex-shrink-0" />
                        <span className="text-xs font-medium text-[var(--icon-cyan-text)]">Delivery recorded — record the postnatal examination to complete the visit.</span>
                      </div>
                      <button onClick={goToPostnatalTab}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-text)] text-white hover:opacity-90 transition-all">
                        <Heart className="w-3 h-3" /> Record Postnatal <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  <SectionCard icon={<Hospital className="w-4 h-4 text-[var(--icon-green-text)]" />} title="Delivery Records"
                    count={deliveries.filter((d: any) => d.attendanceId === selectedAttendanceId).length}
                    countCls="bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]"
                    action={<AddBtn onClick={() => { setEditingDelivery(null); setShowDeliveryModal(true); }} label="Add" />}
                    maxH="max-h-[600px]">
                    {deliveries.filter((d: any) => d.attendanceId === selectedAttendanceId).length === 0
                      ? <EmptySlate icon={<Hospital className="w-9 h-9" />} label="No delivery records for this visit"
                        action={<button onClick={() => { setEditingDelivery(null); setShowDeliveryModal(true); }} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] hover:opacity-90 transition-all">Add Record</button>} />
                      : <div className="divide-y divide-[var(--border-color)]">
                        {deliveries.filter((d: any) => d.attendanceId === selectedAttendanceId).map((d: any) => (
                          <div key={d.id} className="p-4 hover:bg-[var(--bg-main)] transition-colors">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-bold text-[var(--text-primary)]">Delivery — {formatDate(d.deliveryDate)}</p>
                                <div className="flex flex-wrap gap-2 mt-1.5">
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]">{d.deliveryType?.replace(/_/g, ' ')}</span>
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]">{d.deliveryOutcome?.replace(/_/g, ' ')}</span>
                                  {d.birthWeight && <span className="text-[10px] text-[var(--text-tertiary)]">Wt: {d.birthWeight}g</span>}
                                  {d.gestationWeeks && <span className="text-[10px] text-[var(--text-tertiary)]">{d.gestationWeeks}wks</span>}
                                </div>
                              </div>
                              <div className="flex gap-0.5">
                                <button onClick={() => { setSelectedDelivery(d); setShowDeliveryDetails(true); }} className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Eye className="w-3.5 h-3.5" /></button>
                                <button onClick={() => { setEditingDelivery(d); setShowDeliveryModal(true); }} className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Edit className="w-3.5 h-3.5" /></button>
                                <button onClick={() => handleDeleteDeliveryRecord(d.id)} className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-red-text)] hover:bg-[var(--icon-red-bg)] transition-all"><Trash2 className="w-3.5 h-3.5" /></button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>}
                  </SectionCard>

                  {diagnosisCard}
                </div>
              )}

              {/* ── POSTNATAL TAB ── */}
              {activeTab === 'postnatal' && (
                <div className="p-4 space-y-4">
                  <SectionCard icon={<Heart className="w-4 h-4 text-[var(--icon-cyan-text)]" />} title="Postnatal Examinations"
                    count={postnatalRecords.filter((p: any) => p.attendanceId === selectedAttendanceId).length}
                    action={<AddBtn onClick={() => { setEditingPostnatal(null); setShowPostnatalModal(true); }} label="Add" />}
                    maxH="max-h-[600px]">
                    {postnatalRecords.filter((p: any) => p.attendanceId === selectedAttendanceId).length === 0
                      ? <EmptySlate icon={<Heart className="w-9 h-9" />} label="No postnatal examinations for this visit"
                        action={<button onClick={() => { setEditingPostnatal(null); setShowPostnatalModal(true); }} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all">Add Exam</button>} />
                      : <div className="divide-y divide-[var(--border-color)]">
                        {postnatalRecords.filter((p: any) => p.attendanceId === selectedAttendanceId).map((pn: any) => (
                          <div key={pn.id} className="p-4 hover:bg-[var(--bg-main)] transition-colors">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-bold text-[var(--text-primary)]">Postnatal Day {pn.dayNumber}</p>
                                <p className="text-[11px] text-[var(--text-tertiary)] mt-0.5">{new Date(pn.examinationDate).toLocaleString()}</p>
                                <div className="flex flex-wrap gap-2 mt-1.5">
                                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${pn.maternalCondition === 'good' ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : pn.maternalCondition === 'fair' ? 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]' : 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]'}`}>
                                    Maternal: {pn.maternalCondition}
                                  </span>
                                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${pn.breastfeedingStatus === 'exclusive' ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : 'bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)]'}`}>
                                    BF: {pn.breastfeedingStatus}
                                  </span>
                                </div>
                              </div>
                              <div className="flex gap-0.5">
                                <button onClick={() => { setSelectedPostnatal(pn); setShowPostnatalDetails(true); }} className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Eye className="w-3.5 h-3.5" /></button>
                                <button onClick={() => { setEditingPostnatal(pn); setShowPostnatalModal(true); }} className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)] transition-all"><Edit className="w-3.5 h-3.5" /></button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>}
                  </SectionCard>

                  {diagnosisCard}
                </div>
              )}

              {/* ── VITALS TAB (history table) ── */}
              {activeTab === 'vitals' && (
                <div className="p-4">
                  <SectionCard icon={<Activity className="w-4 h-4 text-[var(--icon-cyan-text)]" />} title="Vitals History" count={allVitals.length} maxH="max-h-[600px]">
                    {allVitals.length === 0
                      ? <EmptySlate icon={<Activity className="w-8 h-8" />} label="No vitals recorded for this visit" />
                      : (
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
                            <tr>
                              <TH>Date / Time</TH><TH>BP</TH><TH>Temp</TH><TH>Pulse</TH><TH>Resp</TH>
                              <TH>SpO₂</TH><TH>Weight</TH><TH>Height</TH><TH>BMI</TH><TH>MUAC</TH>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-color)]">
                            {[...allVitals].reverse().map((v: any) => (
                              <tr key={v.id || v.recordedAt} className="hover:bg-[var(--bg-main)] transition-colors">
                                <TD>{new Date(v.recordedAt || v.createdAt).toLocaleString()}</TD>
                                <TD className="font-semibold">{v.bloodPressure || '—'}</TD>
                                <TD>{v.temperature ? `${v.temperature}°C` : '—'}</TD>
                                <TD>{v.pulse || '—'}</TD>
                                <TD>{v.respiration || '—'}</TD>
                                <TD>{v.spo2 ? `${v.spo2}%` : '—'}</TD>
                                <TD>{v.weight ? `${v.weight}kg` : '—'}</TD>
                                <TD>{v.height ? `${v.height}cm` : '—'}</TD>
                                <TD>{v.bmi || '—'}</TD>
                                <TD>{v.muac || '—'}</TD>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                  </SectionCard>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT SIDEBAR */}
          <div className="w-64 xl:w-72 flex-shrink-0 sticky top-20">
            <div
              className="bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] overflow-hidden flex flex-col"
              style={{
                height: 'calc(100vh - 100px)',
                boxShadow: 'var(--shadow-sm)',
              }}
            >
              {/* Clinical notes */}
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-main)] flex-shrink-0">
                <div className="flex items-center gap-2"><ClipboardList className="w-4 h-4 text-[var(--icon-cyan-text)]" /><span className="text-xs font-semibold text-[var(--text-primary)]">Clinical Notes</span></div>
                {canAddEntries && <button onClick={() => openNoteModal('clinical')} className="flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"><Plus className="w-3 h-3" /> Add</button>}
              </div>
              <div className="overflow-y-auto p-3 space-y-2 bg-[var(--bg-card)]" style={{ flex: '1 1 0', minHeight: 0, scrollbarWidth: 'thin' }}>
                {physicianNotes.length ? [...physicianNotes].map((note, index) => ({ note, index })).reverse().map(({note,index}) => (
                  <div key={note.id || index} className="relative">
                    <NoteCard author={note.author || 'Clinical staff'} date={note.date} text={note.text} />
                    {canAddEntries && <button onClick={() => openNoteModal('clinical', index)} className="absolute top-2 right-2 p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)]" title="Edit note"><Edit className="w-3 h-3" /></button>}
                    {note.updatedAt && <p className="px-2 pt-1 text-[9px] text-[var(--text-tertiary)]">Edited by {note.updatedBy || 'Clinical staff'} · {new Date(note.updatedAt).toLocaleString()}</p>}
                  </div>
                )) : <p className="text-center text-[10px] text-[var(--text-tertiary)] pt-6">No clinical notes yet</p>}
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-2 bg-[var(--bg-main)] border-t border-b border-[var(--border-color)] flex-shrink-0">
                <span className="flex items-center gap-1 text-[10px] font-semibold text-[var(--text-primary)]"><FileText className="w-3 h-3" /> Treatment Plan</span>
                {canAddEntries && <button onClick={() => openNoteModal('treatment')} className="flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"><Plus className="w-3 h-3" /> Add</button>}
              </div>
              <div className="overflow-y-auto p-3 space-y-2 bg-[var(--bg-card)]" style={{ flex: '1 1 0', minHeight: 0, scrollbarWidth: 'thin' }}>
                {treatmentNotes.length ? [...treatmentNotes].map((note, index) => ({ note, index })).reverse().map(({note,index}) => (
                  <div key={note.id || index} className="relative">
                    <NoteCard author={note.author || 'Clinical staff'} date={note.date} text={note.text} />
                    {canAddEntries && <button onClick={() => openNoteModal('treatment', index)} className="absolute top-2 right-2 p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--icon-cyan-text)]" title="Edit treatment plan"><Edit className="w-3 h-3" /></button>}
                    {note.updatedAt && <p className="px-2 pt-1 text-[9px] text-[var(--text-tertiary)]">Edited by {note.updatedBy || 'Clinical staff'} · {new Date(note.updatedAt).toLocaleString()}</p>}
                  </div>
                )) : <p className="text-center text-[10px] text-[var(--text-tertiary)] pt-6">No treatment plan yet</p>}
              </div>
            </div>
          </div>
        </div>

      ) : selectedPatientId && !selectedAttendanceId ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)]">
          <AlertCircle className="w-10 h-10 text-[var(--icon-yellow-text)] opacity-60" />
          <div className="text-center">
            <p className="text-sm font-semibold text-[var(--text-primary)]">No Visit Selected</p>
            <p className="text-xs text-[var(--text-secondary)] mt-1">Select an existing antenatal, delivery or postnatal attendance</p>
          </div>
        </div>
      ) : null}

      {/* ── MODALS ─────────────────────────────────────────────────────────── */}
      {noteModal && (
        <ModalShell
          title={noteModal.section === 'clinical' ? (noteModal.index === null ? 'Add Clinical Note' : 'Edit Clinical Note') : (noteModal.index === null ? 'Add Treatment Plan' : 'Edit Treatment Plan')}
          subtitle={`${getPatientName(selectedPatient)} · ${currentAttendance?.attendanceNumber || 'Current attendance'}`}
          onClose={() => !savingNote && setNoteModal(null)}
          maxW="max-w-xl"
          footer={<div className="flex justify-end gap-2"><button onClick={() => setNoteModal(null)} disabled={savingNote} className="px-3 py-2 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">Cancel</button><button onClick={handleSaveSectionNote} disabled={savingNote || !noteModal.text.trim()} className="px-4 py-2 rounded-lg bg-[var(--icon-cyan-text)] text-white text-xs font-semibold disabled:opacity-50">{savingNote ? 'Saving…' : noteModal.index === null ? 'Add note' : 'Save changes'}</button></div>}
        >
          <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-2">{noteModal.section === 'clinical' ? 'Clinical note' : 'Treatment plan'}</label>
          <textarea autoFocus rows={8} value={noteModal.text} onChange={e => setNoteModal(current => current ? { ...current, text: e.target.value } : current)} placeholder={noteModal.section === 'clinical' ? 'Enter clinical findings and notes…' : 'Enter treatment plan and instructions…'} className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] resize-y" />
          <p className="mt-2 text-[10px] text-[var(--text-tertiary)]">Your user account and the save time will be recorded automatically. Edits retain the original author and timestamp and record the editor and edit time.</p>
        </ModalShell>
      )}

      <DiagnosisModal isOpen={modalType === 'diagnosis'} onClose={() => setModalType(null)} onSuccess={afterModal} attendanceId={selectedAttendanceId} diagnoses={diagnoses} canAdd={canAddEntries} userId={user?.id} />
      <LabTestModal isOpen={modalType === 'lab'} onClose={() => setModalType(null)} onSuccess={afterModal} attendanceId={selectedAttendanceId} labTests={labTestTemplates} canAdd={canAddEntries} userId={user?.id} />
      <ProcedureModal isOpen={modalType === 'procedure'} onClose={() => setModalType(null)} onSuccess={afterModal} attendanceId={selectedAttendanceId} procedures={procedureTemplates} diagnoses={diagnosesList}
        patientId={selectedPatient?.id || selectedPatientId}
        attendanceDate={(currentAttendance as any)?.dateTime || (currentAttendance as any)?.attendanceDate || (currentAttendance as any)?.date || (currentAttendance as any)?.createdAt}
        attendanceType={attendanceType} canAdd={canAddEntries} userId={user?.id} />
      <MedicationModal isOpen={modalType === 'medication'} onClose={() => setModalType(null)} onSuccess={afterModal} attendanceId={selectedAttendanceId} stockItems={stockItems} canAdd={canAddEntries} allergies={recordedAllergies} userId={user?.id} />
      <ScanModal isOpen={modalType === 'scan'} onClose={() => setModalType(null)} onSuccess={afterModal} attendanceId={selectedAttendanceId} scans={scanTemplates} canAdd={canAddEntries} userId={user?.id} />

      {showANCVisitModal && selectedBookingId && selectedAttendanceId && (
        <ANCVisitModal
          isOpen={showANCVisitModal}
          onClose={() => setShowANCVisitModal(false)}
onSuccess={async () => {
  setShowANCVisitModal(false);
  // Re-fetch the active record first to make sure currentRecord.id is fresh,
  // then fetch its visits. This guarantees the list reflects the visit you just saved.
  const pid = selectedPatientId;
  const fresh = pid
    ? await getActiveAntenatalRecordByPatient(pid).catch(() => null)
    : null;
  const recordId = fresh?.id || currentRecord?.id;
  if (recordId) {
    await getANCVisitsByAntenatalRecord(recordId);
  }
  await loadData();
}}
          attendanceId={selectedAttendanceId}
          patientId={selectedPatientId}
          bookingId={selectedBookingId}
          visitNumber={currentVisits.length + 1}
          existingVisit={editingVisit}
          booking={currentRecord}
        />
      )}

      {showDeliveryModal && selectedAttendanceId && (
        <DeliveryModal isOpen={showDeliveryModal} onClose={() => setShowDeliveryModal(false)}
          onSuccess={() => { setShowDeliveryModal(false); getDeliveryRecords({ patientId: selectedPatientId }); loadData(); }}
          attendanceId={selectedAttendanceId} patientId={selectedPatientId} existingDelivery={editingDelivery} />
      )}

      {showPostnatalModal && selectedAttendanceId && (
        <PostnatalModal isOpen={showPostnatalModal} onClose={() => setShowPostnatalModal(false)}
          onSuccess={() => { setShowPostnatalModal(false); getPostnatalRecords({ patientId: selectedPatientId }); loadData(); }}
          attendanceId={selectedAttendanceId} patientId={selectedPatientId} existingPostnatal={editingPostnatal} />
      )}

      {/* ANC Booking Modal */}
      {modalType === 'anc_booking' && selectedAttendanceId && (
        <ANCBookingModal
          isOpen={true}
          onClose={() => setModalType(null)}
          onSuccess={async () => {
            setModalType(null);
            const pid = currentAttendance?.patientId
              || (typeof currentAttendance?.patient === 'object' ? currentAttendance?.patient?.id : null)
              || selectedPatientId;
            if (pid) {
              const record = await getActiveAntenatalRecordByPatient(pid).catch(() => null);
              if (record?.id) await getANCVisitsByAntenatalRecord(record.id);
            }
            await loadData();
          }}
          patientId={
            currentAttendance?.patientId
            || (typeof currentAttendance?.patient === 'object' ? currentAttendance?.patient?.id : null)
            || selectedPatientId
            || ''
          }
          attendanceId={selectedAttendanceId}
          existingRecord={currentRecord?.id ? currentRecord : undefined}
        />
      )}

      {/* Bed/Ward Selection Modal for Maternal Admissions */}
      <BedWardSelectionModalAntenatal
        isOpen={showBedWardModal}
        onClose={() => {
          setShowBedWardModal(false);
          setPendingAdmissionType(null);
        }}
        onConfirm={async (bedId, wardId, wardName, bedNumber) => {
          switch (pendingAdmissionType) {
            case 'antenatal_observation':
              await executeAntenatalAdmission(bedId, wardId, wardName, bedNumber);
              break;
            case 'delivery':
              await executeDeliveryAdmission(bedId, wardId, wardName, bedNumber);
              break;
            case 'postpartum_observation':
              await executePostpartumAdmission(bedId, wardId, wardName, bedNumber);
              break;
          }
        }}
        admissionType={pendingAdmissionType || 'antenatal_observation'}
        isLoading={isProcessingAdmission}
      />

      {/* ANC Visit Details */}
      {showVisitDetails && selectedVisit && (
        <ModalShell title={`ANC Visit #${selectedVisit.visitNumber}`} subtitle={new Date(selectedVisit.visitDate).toLocaleString()}
          onClose={() => setShowVisitDetails(false)}
          footer={
            <div className="flex gap-3 justify-end">
              <button onClick={() => setShowVisitDetails(false)} className="px-4 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-main)] transition-all">Close</button>
              <button onClick={() => { setShowVisitDetails(false); setEditingVisit(selectedVisit); setSelectedBookingId(currentRecord?.id || ''); setShowANCVisitModal(true); }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all">Edit Visit</button>
            </div>
          }>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            {[
              { l: 'Gestational Age', v: `${selectedVisit.gestationalAgeWeeks || '—'} weeks` },
              { l: 'Weight', v: selectedVisit.weight ? `${selectedVisit.weight}kg` : '—' },
              { l: 'Blood Pressure (from Vitals)', v: visitBP(selectedVisit) },
              { l: 'Gravida / Para', v: `${selectedVisit.gravida ?? '—'} / ${selectedVisit.para ?? '—'}` },
              { l: 'Fundal Height', v: selectedVisit.fundalHeight ? `${selectedVisit.fundalHeight}cm` : '—' },
              { l: 'Fetal Heart Rate', v: selectedVisit.fetalHeartRate ? `${selectedVisit.fetalHeartRate}bpm` : '—' },
              { l: 'Presentation', v: selectedVisit.presentation || '—' },
              { l: 'IPTp Given', v: selectedVisit.iptpGiven ? `Yes (Dose ${selectedVisit.iptpDoseNumber})` : 'No' },
              { l: 'TT Given', v: selectedVisit.ttGiven ? `Yes (Dose ${selectedVisit.ttDoseNumber})` : 'No' },
              { l: 'ITN Given', v: selectedVisit.itnGiven ? 'Yes' : 'No' },
              { l: 'Iron/Folate', v: selectedVisit.ironGiven || selectedVisit.folateGiven ? 'Yes' : 'No' },
              { l: 'Malaria Test', v: selectedVisit.malariaTestDone ? `Done (${selectedVisit.malariaTestResult || '—'})` : 'Not done' },
              { l: 'Malaria Treated', v: selectedVisit.malariaTreatmentGiven ? 'Yes' : 'No' },
              { l: 'Danger Signs', v: selectedVisit.dangerSignsPresent ? <span className="text-[var(--icon-red-text)] font-bold">Yes</span> : 'No' },
              { l: 'Referral Made', v: selectedVisit.referralMade ? 'Yes' : 'No' },
            ].map(r => <DetailRow key={r.l} label={r.l} value={r.v} />)}
          </div>
          {selectedVisit.dangerSignsPresent && selectedVisit.dangerSignsList?.length > 0 && (
            <div className="mt-4 px-3 py-2.5 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-red-text)] mb-1">⚠ Danger Signs Recorded</p>
              <p className="text-xs text-[var(--icon-red-text)]">{selectedVisit.dangerSignsList.join(', ')}</p>
            </div>
          )}
          {selectedVisit.referralMade && (
            <div className="mt-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1">Referral Details</p>
              <p className="text-xs text-[var(--text-primary)]">To: {selectedVisit.referredTo || '—'}</p>
              {selectedVisit.referralReason && <p className="text-xs text-[var(--text-secondary)] mt-0.5">Reason: {selectedVisit.referralReason}</p>}
            </div>
          )}
        </ModalShell>
      )}

      {/* Delivery Details */}
      {showDeliveryDetails && selectedDelivery && (
        <ModalShell title="Delivery Details" subtitle={new Date(selectedDelivery.deliveryDate).toLocaleString()}
          onClose={() => setShowDeliveryDetails(false)}
          footer={
            <div className="flex gap-3 justify-end">
              <button onClick={() => setShowDeliveryDetails(false)} className="px-4 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-main)] transition-all">Close</button>
              <button onClick={() => { setShowDeliveryDetails(false); setEditingDelivery(selectedDelivery); setShowDeliveryModal(true); }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--icon-green-bg)] text-[var(--icon-green-text)] hover:opacity-90 transition-all">Edit Delivery</button>
            </div>
          }>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              {[
                { l: 'Delivery Type', v: selectedDelivery.deliveryType?.replace(/_/g, ' ') },
                { l: 'Outcome', v: selectedDelivery.deliveryOutcome?.replace(/_/g, ' ') },
                { l: 'Birth Weight', v: selectedDelivery.birthWeight ? `${selectedDelivery.birthWeight}g` : null },
                { l: 'Gestation Weeks', v: selectedDelivery.gestationWeeks ? `${selectedDelivery.gestationWeeks}wks` : null },
                { l: 'No. of Babies', v: selectedDelivery.numberOfBabies || 1 },
                { l: 'Blood Loss (ml)', v: selectedDelivery.bloodLoss },
                { l: 'APGAR Score', v: selectedDelivery.apgarScore },
                { l: 'Attendant', v: selectedDelivery.attendant },
                { l: 'Postpartum Haemorrhage', v: selectedDelivery.postpartumHaemorrhage ? <span className="text-[var(--icon-red-text)] font-bold">Yes</span> : 'No' },
                { l: 'Est. Blood Loss', v: selectedDelivery.estimatedBloodLoss ? `${selectedDelivery.estimatedBloodLoss}ml` : '—' },
                { l: 'Family Planning Discussed', v: selectedDelivery.familyPlanningDiscussed ? 'Yes' : 'No' },
                { l: 'Male Partner Present', v: selectedDelivery.malePartnerPresentDelivery ? <span className="text-[var(--icon-cyan-text)] font-bold">Yes</span> : 'No' },
              ].map(r => r.v !== null && <DetailRow key={r.l} label={r.l} value={r.v} />)}
            </div>
            {selectedDelivery.complications && (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-red-text)] mb-1">⚠ Complications</p>
                <p className="text-xs text-[var(--icon-red-text)]">{selectedDelivery.complications}</p>
              </div>
            )}
            {selectedDelivery.maternalComplications?.length > 0 && (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-red-text)] mb-1">⚠ Complications</p>
                <p className="text-xs text-[var(--icon-red-text)]">{selectedDelivery.maternalComplications.join(', ')}</p>
              </div>
            )}

            {selectedDelivery.Newborn?.length > 0 && (
              <div className="mt-4 pt-4 border-t border-[var(--border-color)]">
                <p className="text-xs font-bold text-[var(--text-primary)] mb-2">Newborns ({selectedDelivery.Newborn.length})</p>
                <div className="space-y-3">
                  {selectedDelivery.Newborn.map((baby: any, idx: number) => (
                    <div key={baby.id || idx} className="bg-[var(--bg-main)] rounded-lg p-3 border border-[var(--border-color)]">
                      <p className="text-xs font-semibold text-[var(--text-primary)] mb-2">Baby #{baby.babyNumber}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div><span className="text-[var(--text-tertiary)]">Gender:</span> <span className="font-medium text-[var(--text-primary)]">{baby.gender}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Birth Weight:</span> <span className="font-medium text-[var(--text-primary)]">{baby.birthWeight}g</span></div>
                        <div><span className="text-[var(--text-tertiary)]">APGAR 1min:</span> <span className="font-medium text-[var(--text-primary)]">{baby.apgarScore1min || '—'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">APGAR 5min:</span> <span className="font-medium text-[var(--text-primary)]">{baby.apgarScore5min || '—'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Resuscitation:</span> <span className={`font-medium ${baby.resuscitation ? 'text-[var(--icon-red-text)]' : 'text-[var(--icon-green-text)]'}`}>{baby.resuscitation ? 'Yes' : 'No'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Outcome:</span> <span className="font-medium text-[var(--text-primary)]">{baby.outcome?.replace(/_/g, ' ')}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">BF 30min:</span> <span className={`font-medium ${baby.breastfeedingWithin30Min ? 'text-[var(--icon-green-text)]' : 'text-[var(--text-secondary)]'}`}>{baby.breastfeedingWithin30Min ? 'Yes' : 'No'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Eye Prophylaxis:</span> <span className={`font-medium ${baby.eyeProphylaxisGiven ? 'text-[var(--icon-green-text)]' : 'text-[var(--text-secondary)]'}`}>{baby.eyeProphylaxisGiven ? 'Yes' : 'No'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Cord Care:</span> <span className="font-medium text-[var(--text-primary)]">{baby.cordCareMethod?.replace(/_/g, ' ') || '—'}</span></div>
                        <div><span className="text-[var(--text-tertiary)]">Follow-up Weight:</span> <span className="font-medium text-[var(--text-primary)]">{baby.babyWeightAt6to10Days ? `${baby.babyWeightAt6to10Days}g` : '—'}</span></div>
                      </div>
                      {baby.congenitalAnomalies?.length > 0 && (
                        <p className="text-[10px] text-[var(--icon-red-text)] mt-2">Anomalies: {baby.congenitalAnomalies.join(', ')}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {selectedDelivery.notes && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1">Notes</p>
                <p className="text-xs text-[var(--text-primary)] whitespace-pre-wrap">{selectedDelivery.notes}</p>
              </div>
            )}
          </div>
        </ModalShell>
      )}

      {/* Postnatal Details */}
      {showPostnatalDetails && selectedPostnatal && (
        <ModalShell title={`Postnatal Day ${selectedPostnatal.dayNumber} Details`} subtitle={new Date(selectedPostnatal.examinationDate).toLocaleString()}
          onClose={() => setShowPostnatalDetails(false)}
          footer={
            <div className="flex gap-3 justify-end">
              <button onClick={() => setShowPostnatalDetails(false)} className="px-4 py-2 rounded-lg text-xs font-semibold border border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-main)] transition-all">Close</button>
              <button onClick={() => { setShowPostnatalDetails(false); setEditingPostnatal(selectedPostnatal); setShowPostnatalModal(true); }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] hover:opacity-90 transition-all">Edit Exam</button>
            </div>
          }>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              {[
                { l: 'Day Number', v: selectedPostnatal.dayNumber },
                { l: 'Maternal Status', v: selectedPostnatal.maternalCondition },
                { l: 'Breastfeeding', v: selectedPostnatal.breastfeedingStatus },
                { l: 'Lochia', v: selectedPostnatal.lochia },
                { l: 'Uterus Involution', v: selectedPostnatal.uterusInvolution },
                { l: 'Blood Pressure', v: selectedPostnatal.bloodPressure },
                { l: 'Temperature', v: selectedPostnatal.temperature ? `${selectedPostnatal.temperature}°C` : null },
                { l: 'Pulse', v: selectedPostnatal.pulse },
                { l: 'Baby Condition', v: selectedPostnatal.babyCondition },
                { l: 'Baby Weight', v: selectedPostnatal.babyWeight ? `${selectedPostnatal.babyWeight}kg` : '—' },
                { l: 'Baby Temperature', v: selectedPostnatal.babyTemperature ? `${selectedPostnatal.babyTemperature}°C` : '—' },
                { l: 'Cord Condition', v: selectedPostnatal.cordCondition },
                { l: 'Jaundice', v: selectedPostnatal.jaundice ? `Yes (${selectedPostnatal.jaundiceSeverity || '—'})` : 'No' },
                { l: 'BCG Given', v: selectedPostnatal.bcgGiven ? 'Yes' : 'No' },
                { l: 'OPV0 Given', v: selectedPostnatal.opv0Given ? 'Yes' : 'No' },
                { l: 'HepB0 Given', v: selectedPostnatal.hepB0Given ? 'Yes' : 'No' },
                { l: 'Family Planning', v: selectedPostnatal.familyPlanningDiscussed ? `Yes (${selectedPostnatal.familyPlanningMethodAccepted || '—'})` : 'No' },
                { l: 'Exclusive BF at Discharge', v: selectedPostnatal.exclusiveBFAtDischarge ? <span className="text-[var(--icon-green-text)] font-bold">Yes</span> : 'No' },
                { l: 'Male Partner Present', v: selectedPostnatal.malePartnerPresentPNC ? <span className="text-[var(--icon-cyan-text)] font-bold">Yes</span> : 'No' },
              ].map(r => r.v !== null && <DetailRow key={r.l} label={r.l} value={r.v} />)}
            </div>
            {selectedPostnatal.complications && (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-red-text)] mb-1">⚠ Complications</p>
                <p className="text-xs text-[var(--icon-red-text)]">{selectedPostnatal.complications}</p>
              </div>
            )}
            {selectedPostnatal.maternalComplications?.length > 0 && (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-red-text)] mb-1">⚠ Maternal Complications</p>
                <p className="text-xs text-[var(--icon-red-text)]">{selectedPostnatal.maternalComplications.join(', ')}</p>
              </div>
            )}

            {(selectedPostnatal.maternalDangerSigns?.length > 0 || selectedPostnatal.babyDangerSigns?.length > 0) && (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--icon-orange-text)] bg-[var(--icon-orange-bg)]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--icon-orange-text)] mb-1">⚠ Danger Signs</p>
                {selectedPostnatal.maternalDangerSigns?.length > 0 && (
                  <p className="text-xs text-[var(--icon-orange-text)]">Maternal: {selectedPostnatal.maternalDangerSigns.join(', ')}</p>
                )}
                {selectedPostnatal.babyDangerSigns?.length > 0 && (
                  <p className="text-xs text-[var(--icon-orange-text)] mt-1">Baby: {selectedPostnatal.babyDangerSigns.join(', ')}</p>
                )}
              </div>
            )}

            {selectedPostnatal.nextVisitDate && (
              <div className="mt-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-1">Next Visit</p>
                <p className="text-xs text-[var(--text-primary)]">
                  {formatDate(selectedPostnatal.nextVisitDate)}
                  {selectedPostnatal.nextVisitType && ` (${selectedPostnatal.nextVisitType.replace(/_/g, ' ')})`}
                </p>
              </div>
            )}
          </div>
        </ModalShell>
      )}
    </div>
  );
}