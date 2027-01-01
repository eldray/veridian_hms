import { useSmartBack } from '../utils/useSmartBack';
import { getLatestVitalsRecord } from '../utils/latestVitals';
// src/pages/VitalsEntry.tsx - FIXED with refresh and proper vitals display
import { useLiveRefresh } from '../api/realtime';
import { confirmDialog } from '../context/ConfirmDialog';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../store/toastStore';
import { VitalsFormModal } from '../components/vitals/VitalsFormModal';
import { VitalsTrendGraph } from '../components/vitals/VitalsTrendGraph';
import { VitalsHistory } from '../components/vitals/VitalsHistory';
import { PatientAttendanceSelector } from '../components/vitals/PatientAttendanceSelector';
import { PatientVisitHeader } from '../components/ui/PatientVisitHeader';
import { Button, Card, PageHeader } from '../components/ui';
import { VitalsEntryForm } from '../components/vitals/VitalsEntryForm';
import { VitalsSummaryCard } from '../components/vitals/VitalsSummaryCard';
import { AllergyBanner } from '../components/patients/AllergyBanner';
import { getPatientName } from '../utils/patient';
import { useSettingsStore } from '../store/settingsStore';
import { generateVitalsHistoryHTML } from '../utils/pdfTemplates/vitalsHistoryPDF';
import {
  Activity,
  AlertCircle,
  Calendar,
  Clock,
  Heart,
  Printer,
  RefreshCw,
  TrendingUp,
  User,
} from 'lucide-react';

const getEntityId = (entity: { id?: string; _id?: string } | null): string | undefined =>
  entity?.id || entity?._id;

export default function VitalsEntry() {
  const goBack = useSmartBack('/dashboard/vitals');
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { success, error: toastError } = useToast();
  const { hospital, getHospitalDetails } = useSettingsStore();

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [selectedAttendanceId, setSelectedAttendanceId] = useState<string>('');
  const [vitalsList, setVitalsList] = useState<any[]>([]);
  const [vitalsLoading, setVitalsLoading] = useState(false);
  const [showVitalsModal, setShowVitalsModal] = useState(false);
  const [editingVitals, setEditingVitals] = useState<any>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Bumped after a successful save so the inline entry form starts empty for the next reading.
  const [entryKey, setEntryKey] = useState(0);
  
  const initialLoadDone = useRef(false);

  const [navPatient, setNavPatient] = useState<any>(null);

  const {
    attendances,
    getAttendances,
    getAttendance,
    refreshAttendance,
    addVitals,
    updateVitals,
    deleteVitals,
    getVitalsByAttendance,
    canRecordVitals
  } = useAttendanceStore();
  const { patients, loadPatients, fetchPatient } = usePatientStore();
  const { user } = useAuthStore();

  useEffect(() => {
    if (!hospital) void getHospitalDetails().catch(() => undefined);
  }, [hospital, getHospitalDetails]);

  // Derived data — fall back to the directly-fetched patient when the default
  // (paginated) patient list doesn't contain the worklist patient.
  const selectedPatient = patients.find(p => getEntityId(p) === selectedPatientId)
    || (navPatient && getEntityId(navPatient) === selectedPatientId ? navPatient : undefined);
  const selectedAttendance = attendances.find(a => a.id === selectedAttendanceId);
  const canRecord = selectedAttendance ? canRecordVitals(selectedAttendance) : false;
  const isAntenatal = selectedAttendance?.attendanceType === 'antenatal';
  
  // Get patient's attendances for the selector
  const patientAttendances = useMemo(() => {
    if (!selectedPatientId) return [];
    return attendances.filter(a => a.patientId === selectedPatientId);
  }, [attendances, selectedPatientId]);

  const latestVitals = getLatestVitalsRecord(vitalsList);
  
  // ============================================
  // LOAD DATA
  // ============================================
  
  const loadData = async () => {
    try {
      setRefreshing(true);
      // The register is what the patient search box filters over, so it stays loaded.
      const tasks: Promise<any>[] = [loadPatients()];
      // The route normally names the patient or the visit, and autoSelectFromRoute()
      // then asks for that patient's visits in one request. Walking every live visit in
      // the hospital first was a duplicate 50-request job done before the screen opened.
      const routePatientId = (location.state as any)?.patient?.id;
      if (routePatientId) tasks.push(getAttendances({ patientId: routePatientId }));
      else if (selectedPatientId) tasks.push(getAttendances({ patientId: selectedPatientId }));
      else if (!id && !(location.state as any)?.attendanceId) tasks.push(getAttendances({ live: true, limit: 500 }));
      await Promise.all(tasks);
    } catch (err: any) {
      toastError('Load failed', err.message);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  // `silent` is used by the live-refresh handler: a failing background poll must not
  // stack toasts on top of each other.
  const loadVitals = async (attendanceId: string, options?: { silent?: boolean }) => {
    setVitalsLoading(true);
    try {
      const vitals = await getVitalsByAttendance(attendanceId);
      setVitalsList(vitals || []);
    } catch (err: any) {
      console.error('Error loading vitals:', err);
      setVitalsList([]);
      if (!options?.silent) toastError('Vitals Not Loaded', err?.message || 'Could not load the vitals for this visit');
    } finally {
      setVitalsLoading(false);
    }
  };

  // Live updates for the visit being worked on: refresh ONLY that visit and its vitals.
  // The shared visit list is not replaced, so the form never loses the selected visit.
  useLiveRefresh(['encounters'], async () => {
    if (!selectedAttendanceId || isSubmitting) return;
    await refreshAttendance(selectedAttendanceId);
    await loadVitals(selectedAttendanceId, { silent: true });
  });


  // Refresh function - reloads both data and vitals
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadData();
      if (selectedAttendanceId) {
        await loadVitals(selectedAttendanceId);
      }
      success('Refreshed', 'Data updated successfully');
    } catch (err: any) {
      toastError('Refresh failed', err.message);
    } finally {
      setRefreshing(false);
    }
  };

  // ============================================
  // HANDLE NAVIGATION FROM WAITING LIST
  // ============================================
  
  // Resolve the patient + attendance reliably from the route, fetching the specific
  // records by id rather than searching paginated lists that may not contain them.
  const autoSelectFromRoute = useCallback(async () => {
    const statePatient = location.state?.patient;
    let patientId: string | undefined = statePatient?.id;
    let attendanceId: string | undefined = location.state?.attendanceId;

    // No navigation state → the :id param is an attendance id (e.g. from Attendance Details).
    if (!patientId && id) {
      attendanceId = id;
      try { const att = await getAttendance(id); patientId = att?.patientId ?? undefined; } catch { /* ignore */ }
    }
    if (!patientId) return;

    // Load THIS patient's attendances so the derived selectedAttendance resolves.
    const patientAttendances = await getAttendances({ patientId });

    // Resolve the full patient object (default list only holds a page).
    let p = usePatientStore.getState().patients.find(x => x.id === patientId) || statePatient || null;
    if (!p || !p.surname) { try { p = await fetchPatient(patientId); } catch { /* keep summary */ } }
    if (p) setNavPatient(p);
    setSelectedPatientId(patientId);

    if (!attendanceId) {
      attendanceId = [...patientAttendances].sort((a, b) =>
        new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime()
      )[0]?.id;
    }
    if (attendanceId) {
      setSelectedAttendanceId(attendanceId);
      loadVitals(attendanceId);
    }
  }, [id, location.state, getAttendance, getAttendances, fetchPatient]);

  // ============================================
  // EFFECTS
  // ============================================

  // Initial data load (once) — populates the patient/attendance selector lists.
  useEffect(() => {
    if (!initialLoadDone.current) {
      initialLoadDone.current = true;
      loadData();
    }
  }, []);

  // Auto-select patient + attendance whenever the route target changes (after data is ready).
  useEffect(() => {
    if (isLoading) return;
    autoSelectFromRoute();
  }, [id, location.key, isLoading, autoSelectFromRoute]);

  // Load vitals when selected attendance changes
  useEffect(() => {
    if (selectedAttendanceId) {
      loadVitals(selectedAttendanceId);
    } else {
      setVitalsList([]);
    }
  }, [selectedAttendanceId]);

  // ============================================
  // EVENT HANDLERS
  // ============================================
  
  // Open the shared hospital print template in its own window. Opening synchronously
  // from the click avoids popup blockers; the print page can then be printed or saved as PDF.
  const handlePrintVitalsHistory = async () => {
    if (!selectedPatient || !selectedAttendanceId || vitalsList.length === 0) {
      toastError('Cannot print', 'Select a patient and visit with recorded vital signs first');
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toastError('Print window blocked', 'Allow pop-ups for this hospital app, then try again');
      return;
    }
    try {
      let hospitalDetails = hospital;
      if (!hospitalDetails) {
        await getHospitalDetails();
        hospitalDetails = useSettingsStore.getState().hospital;
      }
      const html = generateVitalsHistoryHTML(vitalsList, selectedPatient, selectedAttendance, hospitalDetails);
      printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
    } catch (error: any) {
      printWindow.close();
      toastError('PDF generation failed', error?.message || 'Could not prepare the vitals history printout');
    }
  };

  const handlePatientSelect = (patientId: string) => {
    setSelectedPatientId(patientId);
    setSelectedAttendanceId('');
    setVitalsList([]);
    setEditingVitals(null);
    // Ensure this patient's attendances are loaded for the attendance dropdown.
    getAttendances({ patientId }).catch(() => {});
  };

  const handleAttendanceSelect = (attendanceId: string) => {
    setSelectedAttendanceId(attendanceId);
    setEditingVitals(null);
  };

  const handleClearSelection = () => {
    setSelectedPatientId('');
    setSelectedAttendanceId('');
    setVitalsList([]);
    setEditingVitals(null);
  };

  const handleSubmitVitals = async (vitalsData: any) => {
    if (!selectedAttendanceId) {
      toastError('Error', 'No attendance selected');
      return;
    }
    
    if (!selectedAttendance || !canRecordVitals(selectedAttendance)) {
      toastError('Cannot Record', 'Cannot record vitals for this attendance status');
      return;
    }
    
    setIsSubmitting(true);
    try {
      if (editingVitals?.id) {
        await updateVitals(selectedAttendanceId, editingVitals.id, vitalsData);
        success('Vitals Updated', 'Vitals updated successfully!');
      } else {
        await addVitals(selectedAttendanceId, {
          ...vitalsData,
          recordedAt: new Date().toISOString(),
          recordedById: user?.id,
        });
        success('Vitals Recorded', 'Vitals recorded successfully!');
      }

      // IMPORTANT: Force reload vitals after save
      await loadVitals(selectedAttendanceId);

      // Only this visit's row changes when vitals are saved — refresh that one record instead
      // of re-walking every live visit in the hospital.
      await refreshAttendance(selectedAttendanceId);

      setShowVitalsModal(false);
      setEditingVitals(null);
      setEntryKey((k) => k + 1);
    } catch (err: any) {
      console.error('Save error:', err);
      toastError('Save Failed', err.message || 'Failed to save vitals');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditVitals = (vitals: any) => {
    setEditingVitals(vitals);
    setShowVitalsModal(true);
  };

  const handleDeleteVitals = async (vitals: any) => {
    if (!selectedAttendanceId || !vitals.id) return;
    if (!(await confirmDialog({ title: 'Delete vitals', message: 'Are you sure you want to delete these vitals?', confirmText: 'Delete' }))) return;
    
    try {
      await deleteVitals(selectedAttendanceId, vitals.id);
      success('Vitals Deleted', 'Vitals record deleted successfully!');
      await loadVitals(selectedAttendanceId);
    } catch (err: any) {
      toastError('Delete Failed', err.message || 'Failed to delete vitals');
    }
  };

  // ============================================
  // RENDER
  // ============================================
  
  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-3 p-16 text-sm text-[var(--text-secondary)]">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--icon-red-text)] border-t-transparent" />
        Loading vitals…
      </div>
    );
  }

  const hasVisit = !!(selectedAttendanceId && selectedAttendance && selectedPatient);

  return (
    <div className="space-y-3 p-3 sm:space-y-4 sm:p-4 lg:space-y-5 lg:p-5">
      <PageHeader
        title="Vital Signs"
        subtitle="Record and monitor patient vital signs"
        meta={hasVisit ? getPatientName(selectedPatient).toUpperCase() : undefined}
        icon={Activity}
        accent="red"
        onBack={goBack}
        actions={(
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={handleRefresh} disabled={refreshing}>
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Button
              variant="secondary"
              icon={Printer}
              onClick={handlePrintVitalsHistory}
              disabled={!selectedAttendanceId || vitalsList.length === 0 || vitalsLoading}
            >
              Print / PDF
            </Button>
          </>
        )}
      />

      <PatientAttendanceSelector
        patients={patients}
        attendances={patientAttendances}
        selectedPatientId={selectedPatientId}
        selectedAttendanceId={selectedAttendanceId}
        onPatientSelect={handlePatientSelect}
        onAttendanceSelect={handleAttendanceSelect}
        onClearSelection={handleClearSelection}
      />

      {!selectedPatientId && (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-cyan-bg)] px-4 py-3">
          <User className="h-5 w-5 shrink-0 text-[var(--icon-cyan-text)]" />
          <p className="text-sm text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Select a patient</span> from the search above to view or record vitals.
          </p>
        </div>
      )}

      {selectedPatientId && !selectedAttendanceId && (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--icon-yellow-bg)] px-4 py-3">
          <Calendar className="h-5 w-5 shrink-0 text-[var(--icon-yellow-text)]" />
          <p className="text-sm text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Select a visit</span> for {getPatientName(selectedPatient).toUpperCase()} to record vitals.
            {patientAttendances.length === 0 && (
              <span className="ml-1 font-medium text-[var(--icon-red-text)]">No visits found. Create an attendance first.</span>
            )}
          </p>
        </div>
      )}

      {hasVisit && (
        <>
          <PatientVisitHeader patient={selectedPatient} attendance={selectedAttendance} icon={Activity} accent="cyan" />

          <div className="flex flex-wrap items-stretch gap-2">
            <div className="min-w-0 flex-1 basis-[320px]">
              <AllergyBanner
                patientId={selectedPatientId}
                allergies={selectedPatient?.allergies}
                allergyReviewStatus={selectedAttendance.allergyReviewStatus}
              />
            </div>
            {!canRecord && (
              <div className="flex min-w-0 flex-1 basis-[320px] items-center gap-2 rounded-lg border border-[var(--icon-yellow-text)] bg-[var(--icon-yellow-bg)] px-3 py-2">
                <AlertCircle className="h-5 w-5 shrink-0 text-[var(--icon-yellow-text)]" />
                <p className="text-sm text-[var(--icon-yellow-text)]">
                  This visit is <strong>{selectedAttendance.status}</strong>. Vitals can be viewed but not recorded.
                </p>
              </div>
            )}
          </div>

          {/* Latest readings and alerts, one slim card (same as the nursing workspace) */}
          <VitalsSummaryCard vitals={latestVitals} loading={vitalsLoading} />

          {/* Record a reading beside the trend, so a nurse can compare as they type */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
            {canRecord && (
              <Card
                title="Record vitals"
                description="Enter any readings that were taken"
                icon={Heart}
                accent="red"
                className="lg:col-span-5"
              >
                <VitalsEntryForm
                  key={entryKey}
                  layout="inline"
                  isLoading={isSubmitting}
                  previous={latestVitals}
                  onSubmit={handleSubmitVitals}
                />
              </Card>
            )}

            <Card
              title="Trend"
              description={vitalsList.length > 1 ? `${vitalsList.length} readings this visit` : undefined}
              icon={TrendingUp}
              accent="cyan"
              className={canRecord ? 'lg:col-span-7' : 'lg:col-span-12'}
            >
              {vitalsList.length > 1 ? (
                <div className="h-[280px] sm:h-[340px]">
                  <VitalsTrendGraph vitals={vitalsList} isAntenatal={isAntenatal} />
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2 rounded-lg bg-[var(--bg-main)] px-4 py-10 text-center text-xs text-[var(--text-secondary)]">
                  {vitalsLoading ? (
                    <>
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--icon-red-text)] border-t-transparent" />
                      Loading this visit&rsquo;s vitals&hellip;
                    </>
                  ) : (
                    <>
                      <TrendingUp className="h-4 w-4 text-[var(--text-tertiary)]" />
                      A trend appears once there are two or more readings for this visit.
                    </>
                  )}
                </div>
              )}
            </Card>
          </div>

          {vitalsList.length > 0 && (
            <Card
              title="History"
              description={`${vitalsList.length} reading${vitalsList.length !== 1 ? 's' : ''} for this visit`}
              icon={Clock}
              accent="cyan"
            >
              <VitalsHistory
                vitals={vitalsList}
                onEdit={canRecord ? handleEditVitals : undefined}
                onDelete={canRecord ? handleDeleteVitals : undefined}
                isLoading={vitalsLoading}
              />
            </Card>
          )}
        </>
      )}

      {/* Edit a past reading */}
      <VitalsFormModal
        isOpen={showVitalsModal}
        onClose={() => {
          setShowVitalsModal(false);
          setEditingVitals(null);
        }}
        onSubmit={handleSubmitVitals}
        isLoading={isSubmitting}
        initialData={editingVitals ? {
          bloodPressure: editingVitals.bloodPressure || '',
          temperature: editingVitals.temperature,
          pulse: editingVitals.pulse,
          respiration: editingVitals.respiration,
          spo2: editingVitals.spo2,
          weight: editingVitals.weight,
          height: editingVitals.height,
          muac: editingVitals.muac,
          notes: editingVitals.notes || '',
        } : undefined}
        isEditing={!!editingVitals}
        previous={latestVitals}
        isAntenatal={isAntenatal}
        attendanceId={selectedAttendanceId}
        attendanceType={selectedAttendance?.attendanceType}
      />
    </div>
  );
}
