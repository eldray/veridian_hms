import { formatDate, formatDateTime } from '../utils/dateFormat';
import { useSmartBack } from '../utils/useSmartBack';
// src/pages/ScansEntry.tsx — Scans Results Entry (Enhanced UI/UX)
import React, { useState, useEffect, useMemo } from 'react';
import { confirmDialog } from '../context/ConfirmDialog';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useAuthStore } from '../store/authStore';
import { useMedicalServicesStore } from '../store/medicalServicesStore';
import { useToast } from '../store/toastStore';
import { useHospitalStore } from '../store/hospitalStore';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { QueuedVisits, type QueuedVisit } from '../components/worklist/QueuedVisits';
import { ScanModal } from '../components/medical-entries/modals/ScanModal';
import { getScansWorklist } from '../api';
import { ScanResultForm } from '../components/scans/ScanResultForm';
import { ScanReportCard } from '../components/medical-entries/ScanReportCard';
import { generatePDF, openPrintWindow } from '../utils/pdfGenerator';
import { getPatientName } from '../utils/patient';
import { getScanDisplayName, humanScanModality } from '../utils/scan';
import { pickVisit } from '../utils/visitSelection';
import SendDocumentModal from '../components/SendDocumentModal';
import {
  Scan, RefreshCw, AlertCircle, Plus, Clock,
  CheckCircle, Activity, X, Edit, Trash2,
  Printer, Image as ImageIcon, MessageSquare,
  Play, FileText, AlertTriangle,
  ChevronDown, ChevronRight,
  Maximize2,
} from 'lucide-react';
import {
  Badge, Button, PageHeader, Tabs,
  PatientVisitHeader,
  TH, TH_ROW, TD, TR,
  cn,
  type Accent,
} from '../components/ui';

const OUTSTANDING_SCAN_STATUSES = new Set(['requested', 'in_progress']);

/** A visit is "the one to open" when it still owes this department a scan. */
const hasOutstandingScanWork = (visit: any): boolean =>
  (visit?.Scan || []).some((scan: any) => OUTSTANDING_SCAN_STATUSES.has(String(scan?.status)));

// ── Priority pill ──
const PRIORITY_TONES: Record<string, Accent> = {
  stat: 'red',
  urgent: 'orange',
  routine: 'cyan',
};
const PriorityPill: React.FC<{ priority: string }> = ({ priority }) => (
  <Badge tone={PRIORITY_TONES[priority] ?? 'cyan'}>
    {priority === 'stat' && <AlertTriangle className="w-2.5 h-2.5" />}
    {priority?.toUpperCase() || 'ROUTINE'}
  </Badge>
);

type ScanTab = 'pending' | 'in_progress' | 'completed';

/** Pending and in-progress studies: one row each, with the single next action. */
const WorkTable: React.FC<{
  scans: any[];
  mode: 'pending' | 'in_progress';
  canUpdate: boolean;
  onStart: (id: string) => void;
  onEnter: (scan: any) => void;
  onDelete: (id: string) => void;
}> = ({ scans, mode, canUpdate, onStart, onEnter, onDelete }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead className={TH_ROW}>
        <tr>
          <th className={TH}>Study</th>
          <th className={TH}>Body part</th>
          <th className={TH}>Priority</th>
          <th className={TH}>{mode === 'pending' ? 'Requested' : 'Started'}</th>
          <th className={cn(TH, 'text-right')}>Action</th>
        </tr>
      </thead>
      <tbody>
        {scans.map((scan) => (
          <tr key={scan.id} className={TR}>
            <td className={cn(TD, 'whitespace-normal')}>
              <p className="font-semibold text-[var(--text-primary)]">{scan.name}</p>
              <p className="text-xs text-[var(--text-tertiary)]">{humanScanModality(scan)}</p>
              {scan.description && scan.description !== scan.name && (
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">Request: {scan.description}</p>
              )}
            </td>
            <td className={cn(TD, 'text-[var(--text-secondary)]')}>{scan.bodyPart || '—'}</td>
            <td className={TD}><PriorityPill priority={scan.priority} /></td>
            <td className={cn(TD, 'text-[var(--text-secondary)]')}>
              {formatDateTime(mode === 'pending' ? scan.requestedAt : scan.updatedAt)}
            </td>
            <td className={TD}>
              <div className="flex items-center justify-end gap-1.5">
                {mode === 'pending' ? (
                  <Button size="sm" variant="soft" accent="cyan" icon={Play} disabled={!canUpdate} onClick={() => onStart(scan.id)}>Start</Button>
                ) : (
                  <Button size="sm" variant="soft" accent="green" icon={FileText} disabled={!canUpdate} onClick={() => onEnter(scan)}>Enter result</Button>
                )}
                {mode === 'pending' && canUpdate && (
                  <Button size="sm" variant="ghost" iconOnly icon={Trash2} onClick={() => onDelete(scan.id)}
                    aria-label={`Delete request for ${scan.name}`} title="Delete scan request" />
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default function ScansEntry() {
  const defaultGoBack = useSmartBack('/dashboard/scans');
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const returnTo = typeof location.state?.returnTo === 'string' && location.state.returnTo.startsWith('/dashboard/')
    ? location.state.returnTo
    : null;
  const goBack = () => returnTo ? navigate(returnTo) : defaultGoBack();
  const { success, error: toastError } = useToast();
  const { hospital } = useHospitalStore();

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [selectedAttendanceId, setSelectedAttendanceId] = useState<string>('');
  const [showScanModal, setShowScanModal] = useState(false);
  const [showSendResult, setShowSendResult] = useState(false);
  const [sendResultScan, setSendResultScan] = useState<any>(null);
  const [selectedScan, setSelectedScan] = useState<any>(null);
  const [showResultForm, setShowResultForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);

  const {
    attendances, currentAttendance, getAttendance, getAttendances,
    updateScanStatus, removeScan, canAddMedicalEntries, calculateBill,
  } = useAttendanceStore();
  const { patients, loadPatients, fetchPatient } = usePatientStore();
  const { user } = useAuthStore();
  const { scanTemplates, getScanTemplates } = useMedicalServicesStore();

  const [patient, setPatient] = useState<any>(null);
  const [attendance, setAttendance] = useState<any>(null);
  const [allAttendances, setAllAttendances] = useState<any[]>([]);
  const [queueRows, setQueueRows] = useState<QueuedVisit[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  // Direct entry has no patient yet, and sonographers cannot search the patient
  // directory, so the screen offers the same queue the waiting list shows instead.
  const loadQueue = async () => {
    setQueueLoading(true);
    try {
      const response: any = await getScansWorklist();
      // Unwrap the standard API envelope and the worklist object's row array.
      // Also accept direct/intercepted response shapes for transport compatibility.
      const payload = response?.data?.data ?? response?.data ?? response;
      const rows: any[] = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
          ? payload
          : [];
      setQueueRows(rows.map((row) => ({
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
          `${row.scanCount ?? 0} scan${row.scanCount === 1 ? '' : 's'} to report`,
          row.inProgressCount ? `${row.inProgressCount} in progress` : null,
          row.requestedCount ? `${row.requestedCount} requested` : null,
        ].filter(Boolean).join(' · '),
        priority: row.priority,
        waitMinutes: row.waitTime,
      })));
    } catch {
      setQueueRows([]);
    } finally {
      setQueueLoading(false);
    }
  };

  const openQueuedVisit = (row: QueuedVisit) => {
    navigate(`/dashboard/scans/${row.patientId}`, {
      state: {
        patient: {
          id: row.patientId,
          name: row.name,
          imageUrl: row.imageUrl,
          folderNumber: row.folderNumber,
          age: row.age,
          gender: row.gender,
        },
        attendanceId: row.attendanceId,
      },
    });
  };

  const loadData = async () => {
    try {
      setRefreshing(true);
      // A sonographer has no read access to the patient directory, and this page is
      // reached from the scans worklist, so the register is optional here.
      await Promise.all([loadPatients().catch(() => undefined), getScanTemplates(false)]);

      const statePatient = location.state?.patient;
      const patientId = statePatient?.id || id;
      const initialAttendanceId = location.state?.attendanceId;

      if (!patientId && initialAttendanceId) {
        // Counter walk-ins have no Patient row. Open the supplied attendance directly
        // instead of falling back to the general scan queue and losing the ticket context.
        const target = await getAttendance(initialAttendanceId);
        if (target) {
          const client = target.CounterClient || target.counterClient || {};
          setPatient(statePatient || {
            name: client.name || 'Counter customer',
            age: client.ageYears ?? null,
            gender: null,
            folderNumber: null,
            isCounter: true,
          });
          setSelectedPatientId('');
          setSelectedAttendanceId(target.id);
          await getAttendance(target.id);
        }
      } else if (!patientId) {
        await loadQueue();
      }

      if (patientId) {
        const patientAttendances = await getAttendances({ patientId });
        setAllAttendances(patientAttendances);

        let foundPatient = patients.find(p => p.id === patientId) || statePatient || null;
        if (!foundPatient || !foundPatient.surname) {
          try { foundPatient = await fetchPatient(patientId); } catch { /* keep summary */ }
        }
        if (foundPatient) {
          setPatient(foundPatient);
          setSelectedPatientId(patientId);
        }

        // A queued visit can be older than the patient's recent-visit window, so the
        // attendance named by the queue row is fetched on its own if the list missed it.
        let target: any = initialAttendanceId
          ? patientAttendances.find(a => a.id === initialAttendanceId)
          : undefined;
        if (!target && initialAttendanceId) {
          target = await getAttendance(initialAttendanceId).catch(() => null);
          if (target && !patientAttendances.some(a => a.id === target.id)) {
            setAllAttendances([target, ...patientAttendances]);
          }
        }
        target = target || pickVisit(patientAttendances, hasOutstandingScanWork);
        if (target) {
          setSelectedAttendanceId(target.id);
          // Without directory access the only patient record available is the one
          // carried by the visit, and the screen still needs it to draw the header.
          if (!foundPatient) {
            const linked = target.Patient || target.patient || null;
            if (linked) setPatient(linked);
          }
          await getAttendance(target.id);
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
    if (selectedAttendanceId && selectedAttendanceId !== 'undefined' && selectedAttendanceId !== 'null') {
      getAttendance(selectedAttendanceId);
    }
  }, [selectedAttendanceId, getAttendance]);

  useEffect(() => {
    if (currentAttendance) setAttendance(currentAttendance);
  }, [currentAttendance]);

  const handleAttendanceChange = async (attendanceId: string) => {
    setSelectedAttendanceId(attendanceId);
    setSelectedScan(null);
    setShowResultForm(false);
    await getAttendance(attendanceId);
  };

  const handleClearSelection = () => {
    setSelectedAttendanceId('');
    setAttendance(null);
    setSelectedScan(null);
    setShowResultForm(false);
  };

  const canAddEntries = attendance ? canAddMedicalEntries(attendance) : false;
  const canUpdateScan = attendance && ['pending', 'in_progress', 'admitted'].includes(attendance.status);

  const scansList = useMemo(() => {
    if (!currentAttendance?.Scan) return [];
    return currentAttendance.Scan.map((scan: any) => ({
      ...scan,
      id: scan.id,
      name: getScanDisplayName(scan),
      status: scan.status,
      priority: scan.priority || 'routine',
      requestedAt: scan.requestedAt,
      completedAt: scan.completedAt,
      findings: scan.findings,
      impression: scan.impression,
      result: scan.result,
      bodyPart: scan.bodyPart,
      notes: scan.notes,
      imageUrls: scan.imageUrls || [],
    }));
  }, [currentAttendance]);

  const requestedScans = scansList.filter(s => s.status === 'requested');
  const inProgressScans = scansList.filter(s => s.status === 'in_progress');
  const completedScans = scansList.filter(s => s.status === 'completed');

  // Open on the status that still needs work; staff can switch, and an emptied tab falls back.
  const [tab, setTab] = useState<ScanTab | null>(null);
  const counts: Record<ScanTab, number> = { pending: requestedScans.length, in_progress: inProgressScans.length, completed: completedScans.length };
  const activeTab: ScanTab = tab && counts[tab] > 0
    ? tab
    : counts.pending > 0 ? 'pending' : counts.in_progress > 0 ? 'in_progress' : 'completed';

  const handleMarkInProgress = async (scanId: string) => {
    if (!selectedAttendanceId) return;
    try {
      await updateScanStatus(selectedAttendanceId, scanId, {
        status: 'in_progress', performedById: user?.id || '',
      });
      success('Status updated', 'Scan in progress');
      await getAttendance(selectedAttendanceId);
    } catch (error: any) {
      toastError('Update failed', error.message);
    }
  };

  const handleSaveResult = async (scanId: string, resultData: any) => {
    if (!selectedAttendanceId) return;
    setIsSubmitting(true);
    try {
      await updateScanStatus(selectedAttendanceId, scanId, {
        status: 'completed',
        ...resultData,
        performedById: user?.id || '',
        completedAt: new Date().toISOString(),
      });
      success('Result saved', 'Scan completed');
      await getAttendance(selectedAttendanceId);
      setSelectedScan(null);
      setShowResultForm(false);
      await calculateBill(selectedAttendanceId);
    } catch (error: any) {
      toastError('Save failed', error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditResult = (scan: any) => {
    setSelectedScan(scan);
    setShowResultForm(true);
  };

  const handleDeleteScan = async (scanId: string) => {
    if (!(await confirmDialog({ title: 'Delete scan request', message: 'Delete this scan request?', confirmText: 'Delete' }))) return;
    try {
      await removeScan(selectedAttendanceId!, scanId);
      success('Deleted', 'Scan removed');
      await getAttendance(selectedAttendanceId!);
      await calculateBill(selectedAttendanceId!);
    } catch (error: any) {
      toastError('Delete failed', error.message);
    }
  };

  // ── PRINT: single scan ──
  const handlePrintScan = async (scan: any) => {
    if (!patient || !attendance) { toastError('Error', 'Missing patient or attendance info'); return; }
    setPrintingId(scan.id);
    try {
      const scanData = {
        scans: [{
          name: getScanDisplayName(scan),
          bodyPart: scan.bodyPart,
          findings: scan.findings,
          impression: scan.impression,
          result: scan.result,
          imageUrls: scan.imageUrls || [],
          completedAt: scan.completedAt,
          notes: scan.notes || '',
          priority: scan.priority || 'routine',
          scanType: scan.scanType,
          ScanTemplate: scan.ScanTemplate,
          ServiceCatalog: scan.ServiceCatalog,
        }],
        patient: { ...patient, fullName: getPatientName(patient) },
        attendance,
        performedByName: user?.fullName || 'Radiographer',
      };
      const html = generatePDF('scanReport', scanData, hospital);
      openPrintWindow(html, `Scan_${getScanDisplayName(scan).replace(/\s+/g, '_')}_${patient.folderNumber}`);
      success('Print ready', 'Scan report opened for printing');
    } catch (err) {
      console.error('Print failed:', err);
      toastError('Print failed', 'Could not generate scan report');
    } finally {
      setPrintingId(null);
    }
  };

  // ── PRINT: all completed scans ──
  const handlePrintAll = async () => {
    if (!patient || !attendance) { toastError('Error', 'Missing patient or attendance info'); return; }
    if (completedScans.length === 0) { toastError('Nothing to print', 'No completed scans'); return; }
    setPrintingId('all');
    try {
      const scanData = {
        scans: completedScans.map(scan => ({
          name: getScanDisplayName(scan),
          bodyPart: scan.bodyPart,
          findings: scan.findings,
          impression: scan.impression,
          result: scan.result,
          imageUrls: scan.imageUrls || [],
          completedAt: scan.completedAt,
          notes: scan.notes || '',
          priority: scan.priority || 'routine',
          scanType: scan.scanType,
          ScanTemplate: scan.ScanTemplate,
          ServiceCatalog: scan.ServiceCatalog,
        })),
        patient: { ...patient, fullName: getPatientName(patient) },
        attendance,
        performedByName: user?.fullName || 'Radiographer',
      };
      const html = generatePDF('scanReport', scanData, hospital);
      openPrintWindow(html, `Scans_${patient.folderNumber}`);
      success('Print ready', 'All scan reports opened for printing');
    } catch (err) {
      console.error('Print all failed:', err);
      toastError('Print failed', 'Could not generate scan reports');
    } finally {
      setPrintingId(null);
    }
  };

  const handlePrescribeSuccess = async () => {
    setShowScanModal(false);
    await loadData();
    if (selectedAttendanceId) {
      await getAttendance(selectedAttendanceId);
      await calculateBill(selectedAttendanceId);
    }
    success('Scan requested', 'Scan added successfully');
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--bg-main)] flex items-center justify-center p-6">
        <div className="text-center bg-[var(--bg-card)] p-8 rounded-xl border border-[var(--border-color)]">
          <div className="w-12 h-12 border-4 border-[var(--icon-purple-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <h2 className="text-lg font-bold text-[var(--text-primary)]">Loading Scans Data…</h2>
        </div>
      </div>
    );
  }

  // Direct entry starts without a patient until one is picked in the selector;
  // only a patient named in the route that failed to load is an error.
  if (!patient && (id || (location.state as any)?.patient)) {
    return (
      <div className="min-h-screen bg-[var(--bg-main)] flex items-center justify-center p-6">
        <div className="text-center bg-[var(--bg-card)] p-8 rounded-xl border border-[var(--border-color)]">
          <AlertCircle className="w-12 h-12 text-[var(--icon-red-text)] mx-auto mb-3" />
          <h2 className="text-lg font-bold text-[var(--text-primary)] mb-2">Patient Not Found</h2>
          <p className="text-[var(--text-secondary)]">The patient you're looking for doesn't exist.</p>
          <Button
            variant="primary"
            className="mt-4"
            onClick={goBack}
          >
            Back
          </Button>
        </div>
      </div>
    );
  }

  const patientFullName = getPatientName(patient);
  const totalScans = scansList.length;

  return (
    <div className="space-y-4 p-3 sm:space-y-5 sm:p-4 lg:space-y-6 lg:p-6">
      {/* ── HEADER ── */}
      <PageHeader
        title="Scans Management"
        meta={`${patientFullName} · ${totalScans} scan${totalScans !== 1 ? 's' : ''}`}
        icon={Scan}
        accent="purple"
        onBack={goBack}
        actions={(
          <>
            <Button
              variant="ghost"
              iconOnly
              icon={RefreshCw}
              loading={refreshing}
              disabled={refreshing}
              onClick={loadData}
              aria-label="Refresh"
            />
            <Button
              variant="secondary"
              icon={Printer}
              loading={printingId === 'all'}
              disabled={completedScans.length === 0 || printingId === 'all'}
              onClick={handlePrintAll}
              title="Print all completed scans"
            >
              <span className="hidden sm:inline">Print All</span>
              {completedScans.length > 0 && (
                <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--bg-main)] font-bold">
                  {completedScans.length}
                </span>
              )}
            </Button>
            <Button
              variant="soft"
              accent="green"
              iconOnly
              icon={MessageSquare}
              disabled={completedScans.length === 0}
              onClick={() => { setSendResultScan(null); setShowSendResult(true); }}
              aria-label="Send all results"
            />
            <Button
              variant="primary"
              icon={Plus}
              disabled={!canAddEntries}
              onClick={() => setShowScanModal(true)}
            >
              <span className="hidden sm:inline">Request Scan</span>
              <span className="sm:hidden">New</span>
            </Button>
          </>
        )}
      />

      {/* ── SEND MODAL ── */}
      <SendDocumentModal
        open={showSendResult}
        onClose={() => { setShowSendResult(false); setSendResultScan(null); }}
        patient={patient}
        documentType="scan-result"
        entityId={sendResultScan?.id || selectedAttendanceId}
      />

      {/* ── PATIENT / ATTENDANCE SELECTOR ── */}
      <PatientAttendanceSelector
        patients={patient ? [patient, ...patients.filter(p => p.id !== patient.id)] : patients}
        attendances={allAttendances}
        selectedPatientId={selectedPatientId}
        selectedAttendanceId={selectedAttendanceId}
        onPatientSelect={async (patientId) => {
          setSelectedPatientId(patientId);
          setSelectedAttendanceId('');
          setAttendance(null);
          setSelectedScan(null);
          // Resolve the patient before the visits: the picker auto-selects an open visit as
          // soon as they arrive, and the screen renders that visit's patient details.
          let resolved: any = null;
          try { resolved = await fetchPatient(patientId); } catch { /* fall back to the visit's own patient */ }
          let visits: any[] = [];
          try {
            visits = await getAttendances({ patientId });
            setAllAttendances(visits);
            if (!resolved) {
              const linked = visits.find((a: any) => a.Patient || a.patient);
              resolved = linked?.Patient ?? linked?.patient ?? null;
            }
          } catch {
            visits = attendances.filter(a => a.patientId === patientId);
            setAllAttendances(visits);
          }
          if (resolved) setPatient(resolved);
          // Open the visit that owes the department a scan, not merely the most recent one.
          const best = pickVisit(visits, hasOutstandingScanWork);
          if (best) setSelectedAttendanceId(best.id);
        }}
        onAttendanceSelect={handleAttendanceChange}
        onClearSelection={handleClearSelection}
      />

      {!selectedAttendanceId && (
        <QueuedVisits
          title="Scans queue"
          description="Scans waiting for a result — pick a visit to start"
          icon={Scan}
          accent="purple"
          rows={queueRows}
          loading={queueLoading}
          emptyMessage="No scans are waiting. Open the scans waiting list to review completed work."
          onOpen={openQueuedVisit}
          onRefresh={loadData}
          onViewAll={() => navigate('/dashboard/scans')}
        />
      )}

      {/* ── MAIN CONTENT ── */}
      {selectedAttendanceId && attendance && patient && (
        <>
          {/* Patient info bar */}
          <PatientVisitHeader patient={patient} attendance={attendance} icon={Scan} accent="purple" />

          {/* Status warning */}
          {!canUpdateScan && (
            <div className="bg-[var(--icon-yellow-bg)] border border-[var(--border-color)] rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-[var(--icon-yellow-text)] flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm text-[var(--icon-yellow-text)] font-medium">
                  Read-only view
                </p>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  This visit is <strong>{attendance.status}</strong>. Scans can be viewed but not processed.
                </p>
              </div>
            </div>
          )}

          {/* One list, one status at a time; the counts on the tabs replace the stat tiles. */}
          {scansList.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-8 text-center shadow-sm">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--icon-cyan-bg)]">
                <Scan className="h-6 w-6 text-[var(--icon-cyan-text)]" />
              </div>
              <h3 className="mb-1 text-base font-semibold text-[var(--text-primary)]">No scans yet</h3>
              <p className="mx-auto mb-4 max-w-sm text-sm text-[var(--text-secondary)]">No scans have been requested for this visit.</p>
              {canAddEntries && <Button variant="primary" icon={Plus} onClick={() => setShowScanModal(true)}>Request first scan</Button>}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-sm">
              <Tabs
                aria-label="Scan status"
                accent="purple"
                active={activeTab}
                onChange={setTab}
                className="px-2"
                tabs={[
                  { key: 'pending', label: 'Pending', icon: Clock, count: requestedScans.length },
                  { key: 'in_progress', label: 'In progress', icon: Activity, count: inProgressScans.length },
                  { key: 'completed', label: 'Completed', icon: CheckCircle, count: completedScans.length },
                ]}
              />
              {activeTab === 'completed' && completedScans.length > 0 && (
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-2">
                  <p className="text-xs text-[var(--text-secondary)]">
                    {completedScans.length} reported {completedScans.length === 1 ? 'study' : 'studies'} for this visit
                  </p>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" icon={Printer} loading={printingId === 'all'} onClick={handlePrintAll}>Print all</Button>
                    <Button size="sm" variant="secondary" icon={MessageSquare}
                      onClick={() => { setSendResultScan(null); setShowSendResult(true); }}>Send all</Button>
                  </div>
                </div>
              )}

              {activeTab === 'completed' ? (
                completedScans.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-[var(--text-tertiary)]">No scans have been reported for this visit yet.</p>
                ) : (
                  <div className="space-y-3 p-3 sm:p-4">
                    {completedScans.map((scan) => (
                      <ScanReportCard
                        key={scan.id}
                        scan={scan}
                        actions={(
                          <>
                            <Button variant="ghost" size="sm" iconOnly icon={Printer} loading={printingId === scan.id}
                              onClick={() => handlePrintScan(scan)} aria-label={`Print ${scan.name}`} title="Print report" />
                            <Button variant="ghost" size="sm" iconOnly icon={MessageSquare}
                              onClick={() => { setSendResultScan(scan); setShowSendResult(true); }}
                              aria-label={`Send ${scan.name}`} title="Send report" />
                            {canUpdateScan && <Button variant="secondary" size="sm" icon={Edit} onClick={() => handleEditResult(scan)}>Edit result</Button>}
                          </>
                        )}
                      />
                    ))}
                  </div>
                )
              ) : (activeTab === 'pending' ? requestedScans : inProgressScans).length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[var(--text-tertiary)]">
                  {activeTab === 'pending' ? 'Nothing is waiting to be started.' : 'No scan is in progress.'}
                </p>
              ) : (
                <WorkTable
                  scans={activeTab === 'pending' ? requestedScans : inProgressScans}
                  mode={activeTab}
                  canUpdate={!!canUpdateScan}
                  onStart={handleMarkInProgress}
                  onEnter={handleEditResult}
                  onDelete={handleDeleteScan}
                />
              )}
            </div>
          )}
        </>
      )}

      {/* ── MODALS ── */}
      {selectedAttendanceId && (
        <ScanModal
          isOpen={showScanModal}
          onClose={() => setShowScanModal(false)}
          onSuccess={handlePrescribeSuccess}
          attendanceId={selectedAttendanceId}
          scans={scanTemplates}
          canAdd={canAddEntries}
          userId={user?.id}
          userName={user?.fullName}
        />
      )}

      {showResultForm && selectedScan && (
        <ScanResultForm
          scan={selectedScan}
          onSaveResult={handleSaveResult}
          onClose={() => { setShowResultForm(false); setSelectedScan(null); }}
          saving={isSubmitting}
        />
      )}
    </div>
  );
}