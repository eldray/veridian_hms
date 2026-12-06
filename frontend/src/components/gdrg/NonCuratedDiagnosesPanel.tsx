// Admin review of diagnoses clinicians picked from the full WHO ICD-10 list.
// Frequently used ones should be linked to a G-DRG (and then marked curated) so claims and drug checks can use them.
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle, ChevronDown, ChevronUp, Loader2, ListChecks } from 'lucide-react';
import { getNonCuratedDiagnosisUsage, updateDiagnosis, type NonCuratedDiagnosisUsage } from '../../api';
import { useToast } from '../../store/toastStore';
import { describeApiError, describeApiErrorTitle } from '../../utils/apiError';

export default function NonCuratedDiagnosesPanel() {
  const [rows, setRows] = useState<NonCuratedDiagnosisUsage[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { success, error } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await getNonCuratedDiagnosisUsage()); setFailed(false); }
    catch { setRows([]); setFailed(true); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const promote = async (row: NonCuratedDiagnosisUsage) => {
    setBusyId(row.id);
    try {
      await updateDiagnosis(row.id, { isCurated: true });
      success('Added to curated list', `${row.icdCode} ${row.name}`);
      setRows(prev => prev.filter(r => r.id !== row.id));
    } catch (err: any) {
      error(describeApiErrorTitle(err, 'Update failed'), describeApiError(err, 'Could not mark this diagnosis as curated.'));
    } finally { setBusyId(null); }
  };

  if (!loading && !failed && rows.length === 0) return null;

  return (
    <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <ListChecks className="h-4 w-4 text-[var(--icon-yellow-text)]" />
          Diagnoses picked from the full WHO ICD-10 list
          {!loading && <span className="rounded-full bg-[var(--icon-yellow-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--icon-yellow-text)]">{rows.length}</span>}
        </span>
        {open ? <ChevronUp className="h-4 w-4 text-[var(--text-tertiary)]" /> : <ChevronDown className="h-4 w-4 text-[var(--text-tertiary)]" />}
      </button>
      {open && (
        <div className="border-t border-[var(--border-color)] px-4 py-3">
          <p className="mb-3 text-xs text-[var(--text-secondary)]">
            Most used first. Link each one to a G-DRG (select the tariff below and use Link diagnosis), then mark it curated so claims and drug checks cover it.
          </p>
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" />
            : failed ? <p className="text-xs text-[var(--icon-red-text)]">Could not load the list.</p>
            : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">
                      <th className="py-1 pr-3">ICD-10</th><th className="py-1 pr-3">Diagnosis</th>
                      <th className="py-1 pr-3 text-right">Uses</th><th className="py-1 pr-3">G-DRG</th><th className="py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(r => (
                      <tr key={r.id} className="border-t border-[var(--border-color)]">
                        <td className="py-2 pr-3 font-mono text-[var(--text-primary)]">{r.icdCode}</td>
                        <td className="py-2 pr-3 text-[var(--text-primary)]">{r.name}</td>
                        <td className="py-2 pr-3 text-right text-[var(--text-secondary)]">{r.totalUses}</td>
                        <td className="py-2 pr-3">
                          {r.hasGdrgLink
                            ? <span className="text-[var(--icon-green-text)]">Linked</span>
                            : <span className="text-[var(--icon-yellow-text)]">Not linked</span>}
                        </td>
                        <td className="py-2 text-right">
                          <button type="button" onClick={() => promote(r)} disabled={!r.hasGdrgLink || busyId === r.id}
                            title={r.hasGdrgLink ? 'Mark as curated' : 'Link a G-DRG first'}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-color)] px-2 py-1 font-medium text-[var(--icon-green-text)] hover:bg-[var(--bg-main)] disabled:cursor-not-allowed disabled:opacity-40">
                            {busyId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle className="h-3 w-3" />} Curate
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
