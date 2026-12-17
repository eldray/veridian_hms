// Advisory clinical checks for the open visit: drug-vs-diagnosis, quantities, ICD quality and tariff prompts.
// Findings never block signing; they are prompts for the clinician to review.
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { getEncounterClinicalChecks, type ClinicalChecks, type ClinicalFinding } from '../../api';
import { useLicenseStore } from '../../store/licenseStore';

const SEV: Record<ClinicalFinding['severity'], { label: string; text: string; bg: string }> = {
  high: { label: 'Resolve', text: 'text-[var(--icon-red-text)]', bg: 'bg-[var(--icon-red-bg)]' },
  med: { label: 'Review', text: 'text-[var(--icon-yellow-text)]', bg: 'bg-[var(--icon-yellow-bg)]' },
  low: { label: 'Note', text: 'text-[var(--text-secondary)]', bg: 'bg-[var(--bg-main)]' },
};

interface Props {
  attendanceId: string;
  /** Changes whenever diagnoses or medicines change, so the checks refresh. */
  refreshKey: string;
}

export default function ClinicalChecksButton({ attendanceId, refreshKey }: Props) {
  const [data, setData] = useState<ClinicalChecks | null>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  // Claims vetting is a licensed module; without it the checks are neither requested nor shown.
  const vettingLicensed = useLicenseStore(s => s.has('claimsVetting'));

  useEffect(() => {
    if (!attendanceId || !vettingLicensed) return;
    let cancelled = false;
    const t = setTimeout(() => {
      getEncounterClinicalChecks(attendanceId)
        .then(d => { if (!cancelled) { setData(d); setFailed(false); } })
        .catch(() => { if (!cancelled) setFailed(true); });
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [attendanceId, refreshKey, vettingLicensed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!vettingLicensed || failed || !data) return null;
  const { high, med, low } = data.counts;
  const total = high + med + low;
  const tone = high ? SEV.high : med ? SEV.med : SEV.low;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-lg border border-[var(--border-color)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-main)]">
        {total === 0
          ? <CheckCircle2 className="h-3.5 w-3.5 text-[var(--icon-green-text)]" />
          : <AlertTriangle className={`h-3.5 w-3.5 ${tone.text}`} />}
        Clinical checks
        {total > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${tone.bg} ${tone.text}`}>{total}</span>}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Clinical checks">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div className="relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-main)] px-5 py-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--icon-cyan-text)]" />
                <div>
                  <h2 className="text-sm font-bold text-[var(--text-primary)]">Clinical checks</h2>
                  <p className="text-[11px] text-[var(--text-tertiary)]">Prompts to review before signing. They do not block the record.</p>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--border-color)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-4" style={{ scrollbarWidth: 'thin' }}>
              {total === 0 ? (
                <p className="flex items-center gap-2 py-6 text-sm text-[var(--icon-green-text)]"><CheckCircle2 className="h-4 w-4" /> No issues found with the diagnoses and medicines recorded so far.</p>
              ) : data.findings.map((f, i) => (
                <div key={`${f.ruleId}-${i}`} className="rounded-lg border border-[var(--border-color)] p-3">
                  <div className="mb-1 flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${SEV[f.severity].bg} ${SEV[f.severity].text}`}>{SEV[f.severity].label}</span>
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">{f.category}</span>
                  </div>
                  <p className="text-xs text-[var(--text-primary)]">{f.message}</p>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{f.advice}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
