// src/pages/Theatre.tsx — Theatre queue on the shared UI primitives
import { useEffect, useMemo, useState } from 'react';
import { PatientAvatar } from '../components/patients/PatientAvatar';
import { getPatientName, getPatientFolderNumber, getAttendanceNumber } from '../utils/patient';
import { formatDateTime } from '../utils/dateFormat';
import { useNavigate } from 'react-router-dom';
import { useLiveRefresh } from '../api/realtime';
import { useWorklistStore } from '../store/worklistStore';
import { WorklistViewControls } from '../components/worklist/WorklistViewControls';
import { useToast } from '../store/toastStore';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bed,
  Calendar,
  CheckCircle,
  Clock,
  Eye,
  FileText,
  History,
  RefreshCw,
  Scissors,
  User,
  Users,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  humanStatus,
  PageHeader,
  Pagination,
  SearchInput,
  StatCard,
  statusTone,
  TD,
  TH,
  TH_ROW,
  TR,
  cn,
  type BadgeTone,
} from '../components/ui';

const PRIORITY_TONES: Record<string, BadgeTone> = {
  stat: 'red',
  critical: 'red',
  urgent: 'orange',
};

const PRIORITY_LABELS: Record<string, string> = {
  stat: 'STAT',
  critical: 'STAT',
  urgent: 'URGENT',
};

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In Progress',
  completed: 'Completed',
};

/** The API counts the procedures in the group, not just the ones still to do. */
const pendingProcedureCount = (item: any) =>
  (item.scheduledCount || 0) + (item.inProgressCount || 0);

const scheduleLabel = (iso?: string | null) => {
  if (!iso) return 'Not scheduled';
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  const magnitude = Math.abs(minutes);
  const hours = Math.floor(magnitude / 60);
  const label = hours >= 24
    ? `${Math.floor(hours / 24)}d ${hours % 24}h`
    : `${hours}h ${magnitude % 60}m`;
  return minutes >= 0 ? `In ${label}` : `Overdue ${label}`;
};

export default function Theatre() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(10);

  const { worklistItems, fetchWorklist, view, isLoading: worklistLoading, error: worklistError } = useWorklistStore();
  useLiveRefresh(['encounters', 'nursing'], () => fetchWorklist('theatre', { silent: true }));

  const loadData = async () => {
    try {
      setRefreshing(true);
      setIsLoading(true);
      await fetchWorklist('theatre');
      const error = useWorklistStore.getState().error;
      if (error) {
        toastError('Load failed', error);
        return;
      }
      success('Data loaded', 'Theatre queue ready');
    } catch (err: any) {
      toastError('Load failed', err.message || 'Could not load data');
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // The server returns the queue for the active view, so no status split happens here.
  const filteredPatients = useMemo(() => {
    if (!searchQuery) return worklistItems;
    const lower = searchQuery.toLowerCase();
    return worklistItems.filter((item: any) =>
      getPatientName(item).toLowerCase().includes(lower) ||
      getPatientFolderNumber(item).toLowerCase().includes(lower) ||
      getAttendanceNumber(item).toLowerCase().includes(lower) ||
      (item.procedureNames || '').toLowerCase().includes(lower),
    );
  }, [worklistItems, searchQuery]);

  const totalPages = Math.ceil(filteredPatients.length / itemsPerPage);
  const paginatedPatients = filteredPatients.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage,
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [view, searchQuery]);

  const isDone = view === 'completed';
  const isOutstanding = view === 'outstanding';

  const stats = {
    patients: filteredPatients.length,
    openProcedures: filteredPatients.reduce((sum, item: any) => sum + pendingProcedureCount(item), 0),
    inProgress: filteredPatients.filter((item: any) => item.status === 'in_progress').length,
    completedProcedures: filteredPatients.reduce((sum, item: any) => sum + (item.completedCount || 0), 0),
    urgent: filteredPatients.filter(
      (item: any) => item.priority === 'urgent' || item.priority === 'stat' || item.priority === 'critical',
    ).length,
  };

  const queueTitle = isDone
    ? `Procedures Completed (${filteredPatients.length} patients)`
    : isOutstanding
      ? `Awaiting Results — Closed Visits (${filteredPatients.length} patients)`
      : `Theatre Waiting List (${filteredPatients.length} patients)`;

  const handlePatientClick = (item: any) => {
    navigate(`/dashboard/theatre/${item.patientId}`, {
      state: {
        patient: {
          id: item.patientId,
          name: getPatientName(item),
          folderNumber: getPatientFolderNumber(item),
          age: item.patient?.age,
          gender: item.patient?.gender,
        },
        attendanceId: item.attendanceId,
        procedureId: item.procedureIds?.[0] || item.nextProcedure?.id || null,
        procedure: item,
      },
    });
  };

  // ── Pieces of a row, shared by the table (wide screens) and the cards (narrow ones) ──
  const statusOf = (item: any) => (isOutstanding ? item.attendanceStatus : item.status);
  const statusBadge = (item: any) => (
    <Badge tone={statusTone(statusOf(item))} dot size="sm">
      {STATUS_LABELS[statusOf(item)] ?? humanStatus(statusOf(item))}
    </Badge>
  );
  const priorityBadge = (item: any) => (isDone ? null : (
    <Badge tone={PRIORITY_TONES[item.priority] ?? 'blue'} dot size="sm">
      {PRIORITY_LABELS[item.priority] ?? 'ROUTINE'}
    </Badge>
  ));
  const patientSub = (item: any) => [
    item.patient?.age != null && item.patient?.age !== '' ? `${item.patient.age} years` : null,
    item.patient?.gender,
    getPatientFolderNumber(item) || null,
  ].filter(Boolean).join(' · ');
  const locationLabel = (item: any) => (
    <span className="inline-flex items-start gap-1 text-[var(--text-secondary)]">
      <Bed className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        {item.location?.bed || item.location?.ward || 'Theatre'}
        {item.location?.ward && item.location?.bed && <span className="block text-xs">({item.location.ward})</span>}
      </span>
    </span>
  );
  const proceduresCell = (item: any) => (
    <>
      <p className="line-clamp-2 break-words text-sm text-[var(--text-primary)]">
        {item.procedureNames || item.nextProcedure?.name || '—'}
      </p>
      <p className="text-[10px] text-[var(--text-tertiary)]">
        {item.procedureCount || 0} procedure{(item.procedureCount || 0) === 1 ? '' : 's'}
        {!isDone && item.scheduledCount ? ` · ${item.scheduledCount} scheduled` : ''}
      </p>
    </>
  );
  const scheduleHeading = isDone ? 'Completed' : isOutstanding ? 'Owing' : 'Schedule';
  const scheduleCell = (item: any) => {
    if (isDone) {
      return (
        <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
          <CheckCircle className="h-3.5 w-3.5 shrink-0" /> {item.completedCount || 0} completed
        </span>
      );
    }
    const when = isOutstanding
      ? `owing ${Math.floor((item.waitTime || 0) / 60)}h ${(item.waitTime || 0) % 60}m`
      : item.status === 'in_progress' ? 'In progress' : scheduleLabel(item.earliestScheduledDate);
    return (
      <div className="space-y-0.5 text-xs">
        <p className="flex items-start gap-1 text-[var(--text-secondary)]">
          <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{item.earliestScheduledDate ? formatDateTime(item.earliestScheduledDate) : 'Not scheduled'}</span>
        </p>
        <p className="flex items-center gap-1 text-[var(--text-tertiary)]">
          <Clock className="h-3.5 w-3.5 shrink-0" /> {when}
        </p>
      </div>
    );
  };
  const actionLabel = isDone ? 'View Report' : isOutstanding ? 'Complete' : 'Manage';
  const actionAccent = isDone ? 'blue' : isOutstanding ? 'orange' : 'purple';
  const actionButton = (item: any, fullWidth = false) => (
    <Button
      size="sm"
      variant="soft"
      accent={actionAccent}
      icon={isDone ? FileText : Eye}
      fullWidth={fullWidth}
      onClick={(e) => { e.stopPropagation(); handlePatientClick(item); }}
    >
      {actionLabel}
    </Button>
  );

  const queueHeader = (
    <PageHeader
      title="Theatre Management"
      subtitle="Surgical waiting list, completed procedures and closed visits owing a procedure"
      icon={Scissors}
      accent="purple"
      backTo="/dashboard"
      actions={(
        <>
          <Button variant="secondary" icon={FileText} onClick={() => navigate('/dashboard/theatre/entry')}>
            Procedure Entry
          </Button>
          <Button icon={RefreshCw} loading={refreshing} onClick={loadData}>Refresh</Button>
        </>
      )}
    />
  );

  if (isLoading || worklistLoading) {
    return (
      <div className="w-full min-w-0 max-w-full min-h-0 flex flex-col gap-4 sm:gap-5 lg:gap-6 overflow-x-hidden p-3 sm:p-4 lg:p-6 lg:h-full lg:overflow-hidden">
        {queueHeader}
        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl py-6 text-center">
          <div className="w-8 h-8 border-4 border-[var(--icon-purple-text)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-[var(--text-secondary)]">Loading Theatre Queue…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 max-w-full min-h-0 flex flex-col gap-4 sm:gap-5 lg:gap-6 overflow-x-hidden p-3 sm:p-4 lg:p-6">
      {queueHeader}

      {worklistError && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)] px-4 py-3 text-sm text-[var(--icon-red-text)]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Could not load the theatre waiting list: {worklistError}</span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <StatCard label="Patients" value={stats.patients} icon={Users} accent="cyan" />
        <StatCard label="Open Procedures" value={stats.openProcedures} icon={Scissors} accent="purple" />
        <StatCard label="In Progress" value={stats.inProgress} icon={Activity} accent="yellow" />
        <StatCard label="Emergency / Urgent" value={stats.urgent} icon={AlertTriangle} accent="red" />
        <StatCard label="Completed Procedures" value={stats.completedProcedures} icon={History} accent="green" />
      </div>

      <Card>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search by patient name, folder number, or procedure…"
        />
      </Card>

      {/* To do, completed, and the procedures still owed on visits already closed */}
      <Card>
        <WorklistViewControls department="theatre" />
      </Card>

      <Card
        title={queueTitle}
        icon={isDone ? History : Scissors}
        accent={isDone ? 'green' : 'purple'}
        padded={false}
        className="flex-1 min-h-0 min-w-0 flex flex-col"
        contentClassName="flex-1 min-h-0 min-w-0 flex flex-col"
      >
        {filteredPatients.length === 0 ? (
          <div className="p-6 text-center">
            {worklistError ? (
              <>
                <AlertCircle className="w-8 h-8 text-[var(--icon-red-text)] mx-auto mb-2 opacity-75" />
                <p className="text-[var(--text-secondary)]">Theatre waiting list unavailable</p>
                <p className="text-sm text-[var(--text-tertiary)] mt-1">Refresh to try again</p>
              </>
            ) : isDone ? (
              <>
                <History className="w-8 h-8 text-[var(--text-tertiary)] mx-auto mb-2 opacity-50" />
                <p className="text-[var(--text-secondary)]">No procedures completed in the last 72 hours</p>
                <p className="text-sm text-[var(--text-tertiary)] mt-1">Performed procedures will appear here</p>
              </>
            ) : isOutstanding ? (
              <>
                <CheckCircle className="w-8 h-8 text-[var(--icon-green-text)] mx-auto mb-2 opacity-50" />
                <p className="text-[var(--text-secondary)]">No closed visit is owing a procedure</p>
                <p className="text-sm text-[var(--text-tertiary)] mt-1">Every procedure scheduled before discharge has been performed</p>
              </>
            ) : (
              <>
                <CheckCircle className="w-8 h-8 text-[var(--icon-green-text)] mx-auto mb-2 opacity-50" />
                <p className="text-[var(--text-secondary)]">No pending procedures</p>
                <p className="text-sm text-[var(--text-tertiary)] mt-1">All procedures have been completed</p>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Narrow screens: one card per patient, so nothing scrolls sideways */}
            <div className="divide-y divide-[var(--border-color)] xl:hidden">
              {paginatedPatients.map((item: any) => (
                <div
                  key={item.id}
                  className="cursor-pointer space-y-3 px-4 py-3 transition-colors hover:bg-[var(--bg-main)]"
                  onClick={() => handlePatientClick(item)}
                >
                  <div className="flex items-start gap-3">
                    <PatientAvatar patient={item.patient} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="hms-display-uppercase truncate text-sm font-semibold text-[var(--text-primary)]">{getPatientName(item)}</p>
                      <p className="break-words text-xs text-[var(--text-secondary)]">{patientSub(item)}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {statusBadge(item)}
                      {priorityBadge(item)}
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                    <div className="min-w-0">
                      <dt className="text-[var(--text-tertiary)]">Visit</dt>
                      <dd className="font-mono text-[var(--text-primary)]">{getAttendanceNumber(item) || '—'}</dd>
                      <dd className="text-[var(--text-secondary)]">{item.attendanceDateTime ? formatDateTime(item.attendanceDateTime) : '—'}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[var(--text-tertiary)]">Location</dt>
                      <dd>{locationLabel(item)}</dd>
                    </div>
                    <div className="col-span-2 min-w-0">
                      <dt className="text-[var(--text-tertiary)]">Procedures</dt>
                      <dd>{proceduresCell(item)}</dd>
                    </div>
                    <div className="col-span-2 min-w-0">
                      <dt className="text-[var(--text-tertiary)]">{scheduleHeading}</dt>
                      <dd>{scheduleCell(item)}</dd>
                    </div>
                  </dl>
                  {actionButton(item, true)}
                </div>
              ))}
            </div>

            {/* Wide screens: a fixed-layout table that always fits its container (cells wrap; no sideways scroll) */}
            <div className="hidden min-w-0 xl:block">
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col style={{ width: '23%' }} />
                  <col style={{ width: '14%' }} />
                  <col style={{ width: '11%' }} />
                  <col style={{ width: '12%' }} />
                  <col style={{ width: '17%' }} />
                  <col style={{ width: '12%' }} />
                  <col style={{ width: '11%' }} />
                </colgroup>
                <thead className={TH_ROW}>
                  <tr>
                    <th className={cn(TH, 'whitespace-normal px-3')}>Patient</th>
                    <th className={cn(TH, 'whitespace-normal px-3')}>Visit</th>
                    <th className={cn(TH, 'whitespace-normal px-3')}>Location</th>
                    <th className={cn(TH, 'whitespace-normal px-3')}>Status</th>
                    <th className={cn(TH, 'whitespace-normal px-3')}>Procedures</th>
                    <th className={cn(TH, 'whitespace-normal px-3')}>{scheduleHeading}</th>
                    <th className={cn(TH, 'whitespace-normal px-3 text-center')}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedPatients.map((item: any) => (
                    <tr key={item.id} className={cn(TR, 'cursor-pointer')} onClick={() => handlePatientClick(item)}>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>
                        <div className="flex items-center gap-3">
                          <PatientAvatar patient={item.patient} size="sm" />
                          <div className="min-w-0">
                            <p className="hms-display-uppercase truncate text-sm font-semibold text-[var(--text-primary)]">{getPatientName(item)}</p>
                            <p className="break-words text-xs text-[var(--text-secondary)]">{patientSub(item)}</p>
                          </div>
                        </div>
                      </td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>
                        <p className="break-all font-mono text-xs text-[var(--text-primary)]">{getAttendanceNumber(item) || '—'}</p>
                        <p className="text-xs text-[var(--text-secondary)]">{item.attendanceDateTime ? formatDateTime(item.attendanceDateTime) : '—'}</p>
                      </td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>{locationLabel(item)}</td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>
                        <div className="flex flex-col items-start gap-1">
                          {statusBadge(item)}
                          {priorityBadge(item)}
                        </div>
                      </td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>{proceduresCell(item)}</td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5')}>{scheduleCell(item)}</td>
                      <td className={cn(TD, 'whitespace-normal px-3 py-2.5 text-center')}>
                        <div className="flex justify-center">{actionButton(item)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Pagination
        page={currentPage}
        totalPages={totalPages}
        itemsPerPage={itemsPerPage}
        totalItems={filteredPatients.length}
        noun="patients"
        onChange={setCurrentPage}
      />
    </div>
  );
}
