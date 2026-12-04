// src/pages/Attendance.tsx - with View All + Sort (patient-owned sorts)
import { getPatientName as getPatientFullName, getPatientFolderNumber, getAttendanceNumber } from '../utils/patient';
// 2026-11-19 pass: data-loading hardened.
// - Cold-start skeleton is owned by the PAGE (isInitialLoading + hasLoadedOnce),
//   not the store's shared isLoading — a failed/hung fetch can no longer freeze
//   the whole page on a permanent spinner.
// - Single in-flight fetch guard: live-refresh socket events and StrictMode
//   double-mounts can't pile up concurrent mega-queries.
// - limit 5000 -> 2000 (the ceiling Admissions proved stable; 5000 with all
//   relations + a concurrent registry download was the 30s-timeout failure mode).
// - Patient registry is now a lazy, one-time NAME FALLBACK: downloaded only if
//   some row arrives without an embedded patient, never alongside the big fetch.
// NOTE: "View All" is capped at the newest 2000 rows. True unbounded View All
// needs server-side pagination (like Audit Logs) — pending attendanceStore review.
import { useLiveRefresh } from '../api/realtime';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAttendanceStore } from '../store/attendanceStore';
import { usePatientStore } from '../store/patientStore';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../store/toastStore';
import NewAttendanceModal from '../components/NewAttendanceModal';
import { PatientAvatar } from '../components/patients/PatientAvatar';
import {
  Badge, Button, Card, cn, FilterSelect, humanStatus, INPUT, LinkButton, PageHeader, Pagination,
  SearchInput, Segmented, statusTone, TABLE_SHELL, TD, TD_MONO, TH, TH_ROW, TR,
} from '../components/ui';
import { Grid, List, RefreshCw, Hospital, FileText, Calendar, Eye, Edit, Pill, FlaskConical, Scissors, DollarSign, CreditCard, Shield, Trash2, User, X, Building, ArrowUpDown, LayoutGrid } from 'lucide-react';
import type { AttendanceType, PaymentMode } from '../types';

type DateFilterType = 'all' | 'today' | 'yesterday' | 'custom';
// Sorts are all patient-owned / visit-owned — nothing needs a new API field
type SortKey = 'newest' | 'oldest' | 'patientName' | 'folder' | 'attendanceNo' | 'type' | 'payment' | 'status' | 'billHigh' | 'billLow';

export default function Attendance() {
  const { success, error } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('list');
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedAttendance, setSelectedAttendance] = useState<any>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState<DateFilterType>('today');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);

  // Cold-start skeleton is owned by the PAGE, not the store — a failed/hung
  // fetch can never leave a shared isLoading flag freezing the whole page again.
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const fetchInFlight = useRef(false);
  const registryRequested = useRef(false);

  const { attendances, getAttendances, deleteAttendance } = useAttendanceStore();
  const { patients, loadPatients } = usePatientStore();
  const { hasRole } = useAuthStore();

  const patientById = useMemo(() => new Map((patients || []).map((p: any) => [p.id, p] as [string, any])), [patients]);

  const findPatient = (attendance: any) => {
    if (!attendance) return null;

    // A counter client may have been registered after earlier walk-in visits.
    // In that case always display the linked Patient identity and folder number,
    // not the older counter-bench name.
    const registeredCounterPatient =
      attendance.counterClient?.Patient || attendance.counterClient?.patient
      || attendance.CounterClient?.Patient || attendance.CounterClient?.patient;
    if (registeredCounterPatient && typeof registeredCounterPatient === 'object') return registeredCounterPatient;

    if (attendance.patient && typeof attendance.patient === 'object') return attendance.patient;
    if (attendance.Patient && typeof attendance.Patient === 'object') return attendance.Patient;
    if (attendance.patientId && typeof attendance.patientId === 'object') return attendance.patientId;
    if (attendance.patientId && typeof attendance.patientId === 'string') {
      const found = patientById.get(attendance.patientId);
      if (found) return found;
    }
    if (attendance.counterClient && typeof attendance.counterClient === 'object') return attendance.counterClient;
    if (attendance.CounterClient && typeof attendance.CounterClient === 'object') return attendance.CounterClient;
    return null;
  };
    const isCounterTicket = (attendance: any) => attendance?.attendanceType === 'walk_in' || Boolean(attendance?.counterClient || attendance?.counterClientId);
  const getBalance = (a: any) => (a.totalBill || 0) - (a.paidAmount || 0);

  // Memoized so live refresh always sees a fresh closure for the current window.
  const getDateRange = useCallback((): { startDate: Date; endDate: Date } | null => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const endOfDay = new Date(); endOfDay.setHours(23, 59, 59, 999);
    switch (dateFilter) {
      case 'all': return null; // View All — no date window (capped at newest 2000)
      case 'today': return { startDate: today, endDate: endOfDay };
      case 'yesterday': {
        const y = new Date(today); y.setDate(y.getDate() - 1);
        const e = new Date(y); e.setHours(23, 59, 59, 999); y.setHours(0, 0, 0, 0);
        return { startDate: y, endDate: e };
      }
      case 'custom':
        if (customStartDate && customEndDate) {
          const s = new Date(customStartDate); s.setHours(0, 0, 0, 0);
          const e = new Date(customEndDate); e.setHours(23, 59, 59, 999);
          return { startDate: s, endDate: e };
        }
        return null;
      default: return null;
    }
  }, [dateFilter, customStartDate, customEndDate]);

  const fetchAttendanceRows = useCallback((silent: boolean) => {
    const range = getDateRange();
    return getAttendances(
      // 2000 matches the ceiling Admissions proved stable. 5000 with all relations
      // is what blew the 30s Axios timeout.
      { limit: 2000, ...(range ? { dateFrom: range.startDate.toISOString(), dateTo: range.endDate.toISOString() } : {}) },
      { silent },
    );
  }, [getAttendances, getDateRange]);

  const loadData = useCallback(async () => {
    if (fetchInFlight.current) return; // one fetch at a time — no pile-ups (also kills StrictMode double-mount)
    fetchInFlight.current = true;
    try {
      setRefreshing(true);
      if (!hasLoadedOnce) setIsInitialLoading(true);
      await fetchAttendanceRows(false);
    } catch (e) { error('Refresh failed', 'Could not load attendance data.'); }
    finally {
      fetchInFlight.current = false;
      setRefreshing(false);
      setIsInitialLoading(false);
      setHasLoadedOnce(true);
    }
  }, [fetchAttendanceRows, hasLoadedOnce, error]);

  // Registry is a NAME FALLBACK only: download it lazily, once, and only if some
  // row arrived without an embedded patient — never alongside the attendance fetch
  // (that concurrency is what overloaded the API/DB on Admissions).
  useEffect(() => {
    if (!hasLoadedOnce || registryRequested.current) return;
    const needsFallback = attendances.some(
      (a: any) => a.patientId && typeof a.patientId === 'string' && !a.patient && !a.Patient && !a.counterClient,
    );
    if (needsFallback) {
      registryRequested.current = true;
      void loadPatients().catch(() => undefined);
    }
  }, [attendances, hasLoadedOnce, loadPatients]);

  const windowReady = !(dateFilter === 'custom' && !(customStartDate && customEndDate));
  useLiveRefresh(
    ['encounters', 'admissions'],
    async () => {
      if (fetchInFlight.current) return; // skip socket events while a fetch is running
      fetchInFlight.current = true;
      try { await fetchAttendanceRows(true); }
      catch { /* silent background refresh — next event retries */ }
      finally { fetchInFlight.current = false; }
    },
    windowReady,
  );

  useEffect(() => {
    if (dateFilter === 'custom' && !(customStartDate && customEndDate)) return;
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFilter, customStartDate, customEndDate]);

  // Filter + Sort — sorting happens AFTER filtering so View All + any sort stays consistent
  const filteredAttendances = useMemo(() => {
    if (!attendances.length) return [];
    const dateRange = getDateRange();
    const filtered = attendances.filter(a => {
      if (dateRange) {
        const d = new Date(a.dateTime || a.createdAt);
        if (d < dateRange.startDate || d > dateRange.endDate) return false;
      }
      if (onlyWithBalance && getBalance(a) <= 0) return false;
      if (searchQuery) {
        const p = findPatient(a);
        const fullName = p ? getPatientFullName(p) : '';
        const lower = searchQuery.toLowerCase();
        return (getAttendanceNumber(a).toLowerCase().includes(lower) || fullName.toLowerCase().includes(lower) || getPatientFolderNumber(a).toLowerCase().includes(lower) || a.complaints?.toLowerCase().includes(lower) || a.attendanceType?.toLowerCase().includes(lower) || a.paymentMode?.toLowerCase().includes(lower) || a.nhisCCC?.toLowerCase().includes(lower));
      }
      return true;
    });
    const byDate = (a: any, b: any) => new Date(b.dateTime || b.createdAt).getTime() - new Date(a.dateTime || a.createdAt).getTime();
    switch (sortKey) {
      case 'oldest': return [...filtered].sort((a, b) => -byDate(a, b));
      case 'patientName': return [...filtered].sort((a, b) => getPatientFullName(findPatient(a)).localeCompare(getPatientFullName(findPatient(b))));
      case 'folder': return [...filtered].sort((a, b) => String(getPatientFolderNumber(findPatient(a)) || '').localeCompare(String(getPatientFolderNumber(findPatient(b)) || '')));
      case 'attendanceNo': return [...filtered].sort((a, b) => String(getAttendanceNumber(a)).localeCompare(String(getAttendanceNumber(b))));
      case 'type': return [...filtered].sort((a, b) => String(a.attendanceType || '').localeCompare(String(b.attendanceType || '')));
      case 'payment': return [...filtered].sort((a, b) => String(a.paymentMode || '').localeCompare(String(b.paymentMode || '')));
      case 'status': return [...filtered].sort((a, b) => String(a.status || '').localeCompare(String(b.status || '')));
      case 'billHigh': return [...filtered].sort((a, b) => (b.totalBill || 0) - (a.totalBill || 0));
      case 'billLow': return [...filtered].sort((a, b) => (a.totalBill || 0) - (b.totalBill || 0));
      case 'newest':
      default: return [...filtered].sort(byDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendances, patientById, searchQuery, dateFilter, customStartDate, customEndDate, sortKey, onlyWithBalance]);

  const totalPages = Math.ceil(filteredAttendances.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginated = filteredAttendances.slice(startIndex, startIndex + itemsPerPage);

  const handleEditAttendance = (att: any) => { setSelectedAttendance(att); setEditModalOpen(true); };
  const handleDeleteAttendance = async (attendanceId: string) => {
    try { await deleteAttendance(attendanceId); setDeleteConfirm(null); success('Attendance Deleted', 'Attendance record has been removed'); loadData(); }
    catch (err: any) { error('Delete Failed', err.message || 'Failed to delete attendance'); }
  };
  const handleEditSuccess = () => { setEditModalOpen(false); setSelectedAttendance(null); loadData(); success('Attendance updated', 'Record saved successfully.'); };
  const handleEditClose = () => { setEditModalOpen(false); setSelectedAttendance(null); };
  const handleRefresh = () => { loadData(); setCurrentPage(1); };
  const goToPage = (page: number) => setCurrentPage(Math.max(1, Math.min(page, totalPages)));
  useEffect(() => { setCurrentPage(1); }, [searchQuery, dateFilter, customStartDate, customEndDate, sortKey, onlyWithBalance]);

  const getAttendanceTypeLabel = (type: AttendanceType) => {
    const m: Record<string, string> = { emergency_acute: 'Emergency/Acute', antenatal: 'Antenatal', postnatal: 'Postnatal', chronic_followup: 'Chronic Follow-up', specialist_consultation: 'Specialist', delivery: 'Delivery', surgery: 'Surgery', general_consultation: 'General Consultation', walk_in: 'Walk-in / Counter' };
    return m[type as string] || (type as string)?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) || 'General Consultation';
  };
  const getPaymentModeLabel = (mode: PaymentMode) => ({ cash: 'Cash', nhis: 'NHIS', private_insurance: 'Private Insurance', corporate: 'Corporate' } as Record<string, string>)[mode as string] || 'Cash';
  const getPaymentModeIcon = (mode: PaymentMode) => {
    switch (mode) {
      case 'nhis': return <Shield className="w-3.5 h-3.5 text-[var(--icon-green-text)]" />;
      case 'private_insurance': return <Hospital className="w-3.5 h-3.5 text-[var(--icon-blue-text)]" />;
      case 'corporate': return <Building className="w-3.5 h-3.5 text-[var(--icon-purple-text)]" />;
      default: return <CreditCard className="w-3.5 h-3.5 text-[var(--text-secondary)]" />;
    }
  };
  const formatDate = (s: string) => { try { return new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return 'Invalid Date'; } };
  const formatDateOnly = (s: string) => { try { return new Date(s).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return 'Invalid Date'; } };
  const canEdit = hasRole(['admin', 'doctor', 'nurse', 'midwife']);
  const canDelete = hasRole(['admin']);
  const getDateFilterDisplay = () => dateFilter === 'all' ? 'All Attendances' : dateFilter === 'today' ? 'Today' : dateFilter === 'yesterday' ? 'Yesterday' : (customStartDate && customEndDate ? `${formatDateOnly(customStartDate)} - ${formatDateOnly(customEndDate)}` : 'Custom Range');
  const dateBtn = (key: DateFilterType, label: string) => (
    <button key={key} onClick={() => { setDateFilter(key); setShowDatePicker(key === 'custom'); setCurrentPage(1); }} className={`px-3 py-1.5 text-sm rounded-lg whitespace-nowrap transition-all ${dateFilter === key ? 'bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]' : 'bg-[var(--bg-main)] text-[var(--text-secondary)] hover:bg-[var(--border-color)]'}`}>{label}</button>
  );

  // Cold-start skeleton only — once data has loaded once, background refreshes
  // never blank the page, and a stuck store flag can't trap this screen.
  if (isInitialLoading && !hasLoadedOnce) {
    return (<div className="space-y-6 p-4 sm:p-6"><PageHeader title="Attendance Management" subtitle="Manage patient visits and clinical records" icon={Calendar} accent="cyan" actions={<Button icon={RefreshCw} loading>Loading...</Button>} /><div className="space-y-4">{[1,2,3,4,5].map(i => (<div key={i} className="bg-[var(--bg-card)] rounded-xl p-4 shadow-sm border border-[var(--border-color)]"><div className="flex items-center gap-4"><div className="w-10 h-10 bg-[var(--bg-main)] rounded-lg animate-pulse" /><div className="flex-1 space-y-2"><div className="h-4 bg-[var(--bg-main)] rounded animate-pulse w-48" /><div className="h-3 bg-[var(--bg-main)] rounded animate-pulse w-32" /></div></div></div>))}</div></div>);
  }

  return (
    <div className="space-y-4 sm:space-y-6 p-4 sm:p-6">
      <PageHeader title="Attendance Management" subtitle="Manage patient visits and clinical records" meta={`${filteredAttendances.length} attendance(s)`} icon={Calendar} accent="cyan" actions={<Button icon={RefreshCw} loading={refreshing} onClick={handleRefresh}>{refreshing ? 'Refreshing...' : 'Refresh'}</Button>} />

      {/* Date Filter Bar — now includes View All */}
      <Card>
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-[var(--text-secondary)]" /><span className="text-sm font-medium text-[var(--text-primary)]">Show:</span></div>
          <div className="flex gap-2 overflow-x-auto max-w-full pb-0.5">
            {dateBtn('all', 'View All')}
            {dateBtn('today', 'Today')}
            {dateBtn('yesterday', 'Yesterday')}
            {dateBtn('custom', 'Custom')}
          </div>
          <button onClick={() => setOnlyWithBalance(v => !v)} className={`px-3 py-1.5 text-sm rounded-lg ${onlyWithBalance ? 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]' : 'bg-[var(--bg-main)] text-[var(--text-secondary)]'}`}>Has Balance</button>
          {showDatePicker && dateFilter === 'custom' && (
            <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto sm:ml-auto">
              <input type="date" aria-label="Custom range start" value={customStartDate} onChange={e => setCustomStartDate(e.target.value)} className={INPUT} />
              <span className="text-[var(--text-secondary)]">to</span>
              <input type="date" aria-label="Custom range end" value={customEndDate} onChange={e => setCustomEndDate(e.target.value)} className={INPUT} />
            </div>
          )}
          <div className="text-xs text-[var(--text-secondary)] ml-auto hidden sm:block">Showing: {getDateFilterDisplay()}</div>
        </div>
      </Card>

      {/* Controls — Search + Sort + View */}
      <Card>
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
          <SearchInput className="w-full lg:max-w-sm" value={searchQuery} onChange={v => { setSearchQuery(v); setCurrentPage(1); }} placeholder="Search by patient name, folder number, complaints..." />
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"><ArrowUpDown className="w-3.5 h-3.5" /> Sort:</div>
            <FilterSelect aria-label="Sort attendances" value={sortKey} onChange={v => setSortKey(v as SortKey)} options={[
              { value: 'newest', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'patientName', label: 'Patient Name A–Z' },
              { value: 'folder', label: 'Folder #' },
              { value: 'attendanceNo', label: 'Attendance #' },
              { value: 'type', label: 'Visit Type' },
              { value: 'payment', label: 'Payment Mode' },
              { value: 'status', label: 'Status' },
              { value: 'billHigh', label: 'Highest Bill' },
              { value: 'billLow', label: 'Lowest Bill' },
            ]} />
            <Segmented aria-label="Attendance layout" value={viewMode} onChange={setViewMode} options={[{ value: 'cards', label: 'Cards', icon: Grid }, { value: 'list', label: 'List', icon: List }]} />
            <FilterSelect aria-label="Rows per page" value={String(itemsPerPage)} onChange={v => { setItemsPerPage(Number(v)); setCurrentPage(1); }} options={[{ value: '10', label: '10 per page' }, { value: '20', label: '20 per page' }, { value: '50', label: '50 per page' }]} />
          </div>
        </div>
      </Card>

      {filteredAttendances.length > 0 && (
        <Card><div className="flex items-center justify-between flex-wrap gap-2"><div><p className="text-sm font-semibold text-[var(--text-primary)]">Showing {paginated.length} of {filteredAttendances.length} attendance records</p>{searchQuery && <p className="text-xs text-[var(--text-secondary)] mt-0.5">Search results for: "{searchQuery}"</p>}</div><div className="flex items-center gap-2 flex-wrap"><Badge tone="yellow" dot size="sm">Pending: {filteredAttendances.filter(a => a.status === 'pending').length}</Badge><Badge tone="green" dot size="sm">Completed: {filteredAttendances.filter(a => a.status === 'completed').length}</Badge><Badge tone="purple" dot size="sm">Admitted: {filteredAttendances.filter(a => a.status === 'admitted').length}</Badge><Badge tone="cyan" dot size="sm">Discharged: {filteredAttendances.filter(a => a.status === 'discharged').length}</Badge></div></div></Card>
      )}

      {filteredAttendances.length === 0 ? (
        <Card padded={false} className="p-8 text-center"><FileText className="w-12 h-12 text-[var(--text-tertiary)] mx-auto mb-4" /><h3 className="text-lg font-bold text-[var(--text-primary)] mb-2">{searchQuery ? 'No Attendances Found' : 'No Attendance Records'}</h3><p className="text-[var(--text-secondary)] text-sm mb-4">{searchQuery ? 'No attendance records match your search criteria.' : `No attendance records found for ${getDateFilterDisplay().toLowerCase()}.`}</p>{searchQuery ? <Button icon={X} onClick={() => setSearchQuery('')}>Clear Search</Button> : dateFilter !== 'today' && <Button variant="soft" accent="cyan" icon={Calendar} onClick={() => setDateFilter('today')}>View Today's Attendances</Button>}</Card>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paginated.map(attendance => {
            const patient = findPatient(attendance); const attendanceId = attendance.id; const totalBill = attendance.totalBill || 0; const fullName = patient ? getPatientFullName(patient) : 'Unknown Patient'; const walkIn = isCounterTicket(attendance);
            return (
              <div key={attendanceId} className="bg-[var(--bg-card)] rounded-xl p-4 shadow-sm border border-[var(--border-color)] hover:shadow-md transition-all group">
                <div className="flex items-start justify-between mb-3"><div className="flex items-center gap-3"><PatientAvatar patient={patient} size="md" /><div><h3 className="font-semibold text-[var(--text-primary)] text-sm leading-tight">{fullName}</h3><p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-main)] px-2 py-1 rounded border border-[var(--border-color)] mt-1">{getPatientFolderNumber(attendance) || (walkIn ? 'Walk-in' : 'No Folder')} • {getAttendanceNumber(attendance) || `ATT-${attendanceId?.slice(-8)}`}</p></div></div><div className="flex items-center gap-1"><Badge tone={statusTone(attendance.status || 'pending')} dot size="sm">{attendance.autoClosedAt ? 'Auto-closed' : humanStatus(attendance.status || 'pending')}</Badge>{canDelete && <Button size="xs" variant="dangerSoft" iconOnly icon={Trash2} aria-label="Delete Attendance" className="opacity-0 group-hover:opacity-100" onClick={() => setDeleteConfirm(attendanceId)} />}</div></div>
                <div className="space-y-2 text-xs mb-3"><div className="flex items-center gap-2 text-[var(--text-secondary)]"><Calendar className="w-3.5 h-3.5" /><span className="font-medium">{formatDate(attendance.dateTime || attendance.createdAt)}</span></div><div className="flex items-center gap-2"><Hospital className="w-3.5 h-3.5 text-[var(--icon-cyan-text)]" /><span className="font-medium text-[var(--icon-cyan-text)]">{getAttendanceTypeLabel(attendance.attendanceType)}</span></div><div className="flex items-center gap-2">{getPaymentModeIcon(attendance.paymentMode)}<span className="font-medium text-[var(--text-primary)]">{getPaymentModeLabel(attendance.paymentMode)}</span></div></div>
                <div className="flex items-center gap-3 mb-3 text-xs text-[var(--text-secondary)]"><span className="flex items-center gap-1"><Pill className="w-3 h-3" />{(attendance.Medication ?? attendance.medications)?.length || 0}</span><span className="flex items-center gap-1"><FlaskConical className="w-3 h-3" />{(attendance.LabTest ?? attendance.labTests)?.length || 0}</span><span className="flex items-center gap-1"><Scissors className="w-3 h-3" />{(attendance.Procedure ?? attendance.procedures)?.length || 0}</span>{totalBill > 0 && <span className="flex items-center gap-1 ml-auto font-medium text-[var(--text-primary)]"><DollarSign className="w-3 h-3" />GHS {totalBill.toFixed(2)}</span>}</div>
                <div className="flex gap-2 pt-3 border-t border-[var(--border-color)]"><LinkButton size="sm" variant="soft" accent="cyan" icon={Eye} className="flex-1" to={`/dashboard/attendance/${attendanceId}`}>View</LinkButton>{canEdit && <Button size="sm" variant="soft" accent="yellow" icon={Edit} className="flex-1" onClick={() => handleEditAttendance(attendance)}>Edit</Button>}</div>
                {deleteConfirm === attendanceId && (<div className="mt-3 p-3 bg-[var(--icon-red-bg)] border border-[var(--border-color)] rounded-lg"><p className="text-[var(--icon-red-text)] text-xs font-medium mb-2">Delete this attendance record?</p><div className="flex gap-2"><Button size="sm" variant="danger" className="flex-1" onClick={() => handleDeleteAttendance(attendanceId)}>Delete</Button><Button size="sm" variant="secondary" className="flex-1" onClick={() => setDeleteConfirm(null)}>Cancel</Button></div></div>)}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {/* MOBILE: cards instead of squeezed table */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {paginated.map(a => {
              const p = findPatient(a); const name = p ? getPatientFullName(p) : 'Unknown Patient';
              return (<div key={a.id} className="bg-[var(--bg-card)] rounded-xl p-4 border border-[var(--border-color)]"><div className="flex items-start justify-between gap-2"><div className="flex items-center gap-3 min-w-0"><PatientAvatar patient={p} size="md" /><div className="min-w-0"><p className="font-semibold text-[var(--text-primary)] truncate">{name}</p><p className="text-xs text-[var(--text-secondary)] font-mono">#{getPatientFolderNumber(a) || 'Walk-in'} • {getAttendanceNumber(a) || '—'}</p></div></div><Badge tone={statusTone(a.status || 'pending')} dot size="sm">{humanStatus(a.status || 'pending')}</Badge></div><dl className="grid grid-cols-2 gap-x-3 gap-y-2 mt-3 text-xs"><div><dt className="text-[var(--text-tertiary)]">Date</dt><dd className="font-medium">{formatDate(a.dateTime || a.createdAt)}</dd></div><div><dt className="text-[var(--text-tertiary)]">Type</dt><dd className="font-medium">{getAttendanceTypeLabel(a.attendanceType)}</dd></div><div><dt className="text-[var(--text-tertiary)]">Payment</dt><dd className="font-medium">{getPaymentModeLabel(a.paymentMode)}</dd></div><div><dt className="text-[var(--text-tertiary)]">Bill</dt><dd className="font-semibold">GHS {(a.totalBill || 0).toFixed(2)}</dd></div></dl><div className="flex gap-2 pt-3 mt-3 border-t border-[var(--border-color)]"><LinkButton variant="soft" accent="cyan" size="sm" icon={Eye} className="flex-1" to={`/dashboard/attendance/${a.id}`}>View</LinkButton>{canEdit && <Button variant="soft" accent="yellow" size="sm" icon={Edit} className="flex-1" onClick={() => handleEditAttendance(a)}>Edit</Button>}</div></div>);
            })}
          </div>
          {/* DESKTOP / TABLET TABLE */}
          <div className={`${TABLE_SHELL} hidden md:block`}><div className="overflow-x-auto"><table className="w-full text-sm min-w-[900px]"><thead className={TH_ROW}><tr><th className={TH}>Patient Name</th><th className={TH}>Folder #</th><th className={TH}>Attendance #</th><th className={TH}>Date & Time</th><th className={TH}>Type</th><th className={TH}>Payment</th><th className={TH}>Status</th><th className={TH}>Actions</th></tr></thead><tbody>
            {paginated.map(attendance => {
              const patient = findPatient(attendance); const attendanceId = attendance.id; const totalBill = attendance.totalBill || 0; const fullName = patient ? getPatientFullName(patient) : 'Unknown Patient'; const walkIn = isCounterTicket(attendance);
              return (<tr key={attendanceId} className={TR}><td className={cn(TD, 'whitespace-normal')}><div className="flex items-center gap-3"><PatientAvatar patient={patient} size="sm" /><p className="font-semibold text-[var(--text-primary)] text-sm">{fullName}</p>{walkIn && <Badge tone="orange" dot size="sm">Walk-in</Badge>}</div></td><td className={TD_MONO}>{getPatientFolderNumber(attendance) || (walkIn ? 'No folder' : 'N/A')}</td><td className={cn(TD_MONO, 'font-semibold text-[var(--icon-cyan-text)]')}>{getAttendanceNumber(attendance) || '—'}</td><td className={TD}>{formatDate(attendance.dateTime || attendance.createdAt)}</td><td className={TD}><span className="inline-flex items-center gap-1 text-xs"><Hospital className="w-3 h-3 text-[var(--icon-cyan-text)]" />{getAttendanceTypeLabel(attendance.attendanceType)}</span></td><td className={cn(TD, 'whitespace-normal')}><div className="flex items-center gap-1.5 text-xs">{getPaymentModeIcon(attendance.paymentMode)}<span className="font-medium">{getPaymentModeLabel(attendance.paymentMode)}</span>{totalBill > 0 && <span className="text-[var(--icon-green-text)] font-bold ml-1">GHS {totalBill.toFixed(2)}</span>}</div></td><td className={TD}><Badge tone={statusTone(attendance.status || 'pending')} dot size="sm">{attendance.autoClosedAt ? 'Auto-closed' : humanStatus(attendance.status || 'pending')}</Badge></td><td className={TD}><div className="flex items-center gap-1.5"><LinkButton size="sm" variant="soft" accent="cyan" iconOnly icon={Eye} aria-label="View Details" to={`/dashboard/attendance/${attendanceId}`} />{canEdit && <Button size="sm" variant="soft" accent="yellow" iconOnly icon={Edit} aria-label="Edit Attendance" onClick={() => handleEditAttendance(attendance)} />}{canDelete && <Button size="sm" variant="dangerSoft" iconOnly icon={Trash2} aria-label="Delete Attendance" onClick={() => setDeleteConfirm(attendanceId)} />}</div></td></tr>);
            })}
          </tbody></table></div></div>
        </>
      )}

      <Pagination page={currentPage} totalPages={totalPages} itemsPerPage={itemsPerPage} totalItems={filteredAttendances.length} noun="attendances" onChange={goToPage} />
      {editModalOpen && selectedAttendance && <NewAttendanceModal patientId={selectedAttendance.patientId} onSuccess={handleEditSuccess} onClose={handleEditClose} isEditMode={true} attendanceData={selectedAttendance} />}
      {/* Shared delete modal for table view (cards keep their inline confirm) */}
      {deleteConfirm && viewMode === 'list' && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"><div className="bg-[var(--bg-card)] rounded-xl p-5 max-w-sm w-full border border-[var(--border-color)]"><h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">Delete Attendance</h3><p className="text-xs text-[var(--text-secondary)] mb-4">This action cannot be undone. All clinical data for this visit will be removed.</p><div className="flex gap-2"><Button variant="danger" className="flex-1" onClick={() => handleDeleteAttendance(deleteConfirm)}>Delete</Button><Button variant="secondary" className="flex-1" onClick={() => setDeleteConfirm(null)}>Cancel</Button></div></div></div>
      )}
    </div>
  );
}