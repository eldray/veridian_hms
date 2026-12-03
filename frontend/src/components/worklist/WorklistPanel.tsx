import { formatDate } from '../../utils/dateFormat';
// components/WorklistPanel.tsx
import React, { useEffect } from 'react';
import { useLiveRefresh } from '../../api/realtime';
import { useWorklistStore, supportsWorklistViews } from '../../store/worklistStore';
import { WorklistViewControls } from './WorklistViewControls';
import { PatientAvatar } from '../patients/PatientAvatar';
import type { DepartmentType, WorklistItem } from '../../types/worklist';
import { getPatientName } from '../../utils/patient';
import {
  Users, AlertCircle, Clock, CheckCircle,
  TrendingUp, Activity, Pill, FileText,
  Scissors, Thermometer, Stethoscope, X,
  RefreshCw
} from 'lucide-react';

interface WorklistPanelProps {
  department: DepartmentType;
  onSelectPatient: (patientId: string, item: WorklistItem) => void;
  onClose: () => void;
}

export const WorklistPanel: React.FC<WorklistPanelProps> = ({
  department,
  onSelectPatient,
  onClose
}) => {
  const {
    worklistItems, stats, isLoading, error, fetchWorklist, selectItem, selectedItem, view
  } = useWorklistStore();

  useEffect(() => {
    fetchWorklist(department);
  }, [department, fetchWorklist]);

  // Live queue: a new visit, vitals, lab/scan request, prescription or status change
  // refreshes this queue within a couple of seconds, without a spinner.
  useLiveRefresh(['encounters', 'nursing'], () => fetchWorklist(department, { silent: true }));

  const hasViewTabs = supportsWorklistViews(department);

  const getDepartmentIcon = () => {
    switch (department) {
      case 'vitals': return Thermometer;
      case 'medical': return Stethoscope;
      case 'lab': return Activity;
      case 'pharmacy': return Pill;
      case 'scans': return FileText;
      case 'theatre': return Scissors;
      case 'maternal': return Users;
      default: return Users;
    }
  };

  const getDepartmentTitle = () => {
    const titles: Record<DepartmentType, string> = {
      vitals: 'Vitals Pending',
      medical: 'Consultation Queue',
      lab: 'Lab Requests',
      pharmacy: 'Prescriptions to Fill',
      scans: 'Scan Requests',
      theatre: "Today's Surgeries",
      maternal: 'Maternity Queue'
    };
    return titles[department];
  };

  const DepartmentIcon = getDepartmentIcon();

  const handleRefresh = () => {
    fetchWorklist(department);
  };

  const handleSelectItem = (item: WorklistItem) => {
    selectItem(item);
    onSelectPatient(item.patientId, item);
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-[var(--bg-card)] text-[var(--text-primary)] rounded-lg p-8 max-w-md w-full mx-4">
          <div className="flex items-center justify-center space-x-3">
            <Clock className="w-6 h-6 text-[var(--icon-cyan-text)] animate-spin" />
            <span className="text-lg font-medium">Loading worklist...</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/50 sm:items-start sm:p-3">
      <div className="flex h-[100dvh] w-full min-w-0 flex-col overflow-hidden bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xl sm:h-full sm:max-w-2xl sm:rounded-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] bg-[var(--icon-cyan-bg)] px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="p-2 bg-[var(--bg-card)] rounded-lg shadow-sm">
              <DepartmentIcon className="w-6 h-6 text-[var(--icon-cyan-text)]" />
            </div>
            <div>
              <h2 className="text-xl font-bold">{getDepartmentTitle()}</h2>
              <p className="text-xs text-[var(--text-secondary)] sm:text-sm">{stats.total} patients requiring attention</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-[var(--bg-main)] rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-[var(--text-secondary)]" />
          </button>
        </div>

        {/* Queue tabs and date filter — only the visit queues have them */}
        {hasViewTabs && (
          <div className="border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-3 sm:px-6">
            <WorklistViewControls department={department} />
          </div>
        )}

        {/* Stats Bar */}
        <div className="grid grid-cols-3 gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-3 sm:gap-4 sm:px-6">
          <div className="text-center">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-xs text-[var(--text-secondary)]">Total</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-[var(--icon-yellow-text)]">{stats.urgent}</div>
            <div className="text-xs text-[var(--text-secondary)]">Urgent</div>
          </div>
          <div className="text-center">
            <div className="text-2xl font-bold text-[var(--icon-red-text)]">{stats.critical}</div>
            <div className="text-xs text-[var(--text-secondary)]">Critical</div>
          </div>
        </div>

        {/* Error State */}
        {error && (
          <div className="border-b border-[var(--border-color)] bg-[var(--icon-red-bg)] px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex items-center space-x-2 text-[var(--icon-red-text)]">
              <AlertCircle className="w-5 h-5" />
              <span>{error}</span>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!error && worklistItems.length === 0 && (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="text-center">
              {view === 'outstanding' ? (
                <>
                  <AlertCircle className="w-16 h-16 text-[var(--icon-green-text)] mx-auto mb-4" />
                  <h3 className="text-lg font-medium mb-2">Nothing left unanswered</h3>
                  <p className="text-[var(--text-secondary)]">No closed visit is still waiting on a lab, scan or procedure result</p>
                </>
              ) : (
                <>
                  <CheckCircle className="w-16 h-16 text-[var(--icon-green-text)] mx-auto mb-4" />
                  <h3 className="text-lg font-medium mb-2">All Caught Up!</h3>
                  <p className="text-[var(--text-secondary)]">
                    {view === 'completed' ? 'Nothing closed in this window' : 'No pending tasks in this department'}
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* Worklist Items */}
        {worklistItems.length > 0 && (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="divide-y divide-[var(--border-color)]">
              {worklistItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleSelectItem(item)}
                  className={`px-4 py-3 hover:bg-[var(--bg-main)] cursor-pointer transition-colors sm:px-6 sm:py-4 ${
                    selectedItem?.id === item.id ? 'bg-[var(--icon-cyan-bg)] border-l-4 border-[var(--icon-cyan-text)]' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                        <PatientAvatar imageUrl={item.patient?.imageUrl} name={getPatientName(item)} size="sm" className="rounded-full bg-[var(--icon-cyan-bg)]" fallbackClassName="text-[var(--icon-cyan-text)]" />
                        <h3 className="min-w-0 break-words font-semibold">
                          {getPatientName(item)}
                        </h3>
                        {item.priority === 'critical' && (
                          <span className="px-2 py-0.5 bg-[var(--icon-red-bg)] text-[var(--icon-red-text)] text-xs font-medium rounded-full">
                            Critical
                          </span>
                        )}
                        {item.priority === 'urgent' && (
                          <span className="px-2 py-0.5 bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)] text-xs font-medium rounded-full">
                            Urgent
                          </span>
                        )}
                        {item.priority === 'stat' && (
                          <span className="px-2 py-0.5 bg-[var(--icon-purple-bg)] text-[var(--icon-purple-text)] text-xs font-medium rounded-full">
                            STAT
                          </span>
                        )}
                      </div>

                      {/* Which record this is: the folder identifies the patient, the attendance
                          number identifies the visit being worked on. */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-xs font-mono text-[var(--text-secondary)]">
                        <span>Folder: <span className="text-[var(--text-primary)]">{item.patient?.folderNumber || '—'}</span></span>
                        <span>Attendance: <span className="text-[var(--text-primary)]">{item.attendanceNumber || '—'}</span></span>
                        {view === 'pending' && item.queueRank === 2 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--icon-yellow-bg)] text-[var(--icon-yellow-text)] font-sans">Overdue — visit never closed</span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-[var(--text-secondary)]">
                        <div>Age: <span className="font-medium text-[var(--text-primary)]">{item.patient?.age || 'N/A'}</span></div>
                        <div>Gender: <span className="font-medium capitalize">{item.patient?.gender || 'N/A'}</span></div>

                        {(item as any).location?.ward && (
                          <div className="col-span-2">
                            Ward: <span className="font-medium text-[var(--text-primary)]">{(item as any).location.ward}</span>
                            {(item as any).location.bed && <span className="ml-2">Bed: {(item as any).location.bed}</span>}
                          </div>
                        )}

                        {department === 'lab' && item.testCount && (
                          <div className="col-span-2">
                            Tests: <span className="font-medium text-[var(--text-primary)]">{item.testCount} pending</span>
                          </div>
                        )}

                        {department === 'pharmacy' && item.itemCount && (
                          <div className="col-span-2">
                            Medications: <span className="font-medium text-[var(--text-primary)]">{item.itemCount} items</span>
                          </div>
                        )}

                        {department === 'scans' && (item as any).scanTypes && (
                          <div className="col-span-2">
                            Studies: <span className="font-medium text-[var(--text-primary)]">{(item as any).scanTypes}</span>
                            {(item as any).scanCount > 0 && <span className="ml-2">({(item as any).scanCount} ordered)</span>}
                          </div>
                        )}

                        {department === 'theatre' && (item as any).procedureName && (
                          <div className="col-span-2">
                            Procedure: <span className="font-medium text-[var(--text-primary)]">{ (item as any).procedureName }</span>
                          </div>
                        )}

                        {view === 'outstanding' && (item as any).outstanding?.length > 0 && (
                          <div className="col-span-2">
                            Still unanswered:{' '}
                            <span className="font-medium text-[var(--text-primary)]">
                              {(item as any).outstanding.map((o: any) => `${o.kind}: ${o.name}`).join(', ')}
                            </span>
                          </div>
                        )}

                        {(item as any).diagnosis && (
                          <div className="col-span-2">
                            Diagnosis: <span className="font-medium text-[var(--text-primary)]">{ (item as any).diagnosis }</span>
                          </div>
                        )}
                      </div>

                      {item.waitTime !== undefined && item.waitTime > 0 && (
                        <div className="mt-2 text-xs text-[var(--icon-orange-text)]">
                          Waiting: {Math.floor(item.waitTime / 60)}h {item.waitTime % 60}m
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-end space-y-2 text-right">
                      <TrendingUp className="w-5 h-5 text-[var(--text-tertiary)]" />
                      <span className="text-xs text-[var(--text-secondary)]">
                        {item.attendanceDateTime ? formatDate(item.attendanceDateTime) :
                         (item as any).admittedAt ? new Date((item as any).admittedAt).toLocaleDateString() :
                         (item as any).requestedAt ? new Date((item as any).requestedAt).toLocaleDateString() :
                         (item as any).scheduledDate ? new Date((item as any).scheduledDate).toLocaleDateString() : 'N/A'}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer Actions */}
        {worklistItems.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--border-color)] bg-[var(--bg-main)] px-4 py-3 sm:px-6 sm:py-4">
            <button
              onClick={handleRefresh}
              className="flex items-center space-x-2 px-4 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-card)] rounded-lg transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Refresh</span>
            </button>
            <div className="text-sm text-[var(--text-secondary)]">
              Click on a patient to load their details
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
