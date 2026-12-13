// src/components/claims/ClaimItUI.tsx
//
// The parts of the screen that show what CLAIM-it said. Both the single-claim page and the batching
// page render the same outcomes, so the wording and colours live here once.
import React from 'react';
import { Hint } from './ClaimUI';
import type {
  ClaimItBlockedClaim,
  ClaimItIssue,
  ClaimItOutcome,
  ClaimItReportCounters,
  ClaimItSubmissionPayload,
  ClaimItStatus,
  ClaimItSubmissionRow,
} from '../../api';

const OUTCOME_STYLE: Record<ClaimItOutcome, { label: string; color: string; background: string }> = {
  passed: { label: 'Submitted', color: '#1b5e20', background: '#c8e6c9' },
  warned: { label: 'Accepted with warnings', color: '#8d6e00', background: '#fff3cd' },
  error: { label: 'Error', color: '#b71c1c', background: '#ffcdd2' },
  // The request reached CLAIM-it but its response could not confirm an outcome. Keep the
  // compact status vocabulary requested by the facility; the detail below explains the uncertainty.
  unknown: { label: 'Error', color: '#b71c1c', background: '#ffcdd2' },
};

export const ClaimItOutcomeBadge: React.FC<{ outcome: ClaimItOutcome }> = ({ outcome }) => {
  const style = OUTCOME_STYLE[outcome] ?? OUTCOME_STYLE.unknown;
  return (
    <span className="text-[11px] font-medium px-2 py-0.5 rounded whitespace-nowrap" style={{ color: style.color, background: style.background }}>
      {style.label}
    </span>
  );
};

/** CLAIM-it's own code / info / help triple — the code is what gets quoted to the claims office. */
export const ClaimItIssues: React.FC<{ issues: ClaimItIssue[] }> = ({ issues }) => {
  if (!issues?.length) return null;
  return (
    <ul className="mt-1 space-y-1">
      {issues.map((issue, index) => (
        <li key={`${issue.code}-${index}`} className="text-[12px] leading-snug">
          <span className={issue.level === 'warning' ? 'text-[var(--icon-yellow-text)] font-medium' : 'text-[var(--icon-red-text)] font-medium'}>
            {issue.code ? `${issue.code}: ` : ''}
          </span>
          <span className="text-[var(--text-primary)]">{issue.info || issue.help || 'No detail returned.'}</span>
          {issue.help && issue.info ? <span className="text-[var(--text-secondary)]"> — {issue.help}</span> : null}
        </li>
      ))}
    </ul>
  );
};

const money = (value: string | null | undefined) => {
  if (value == null || value === '') return '—';
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(2) : String(value);
};

const when = (value: string | Date | null | undefined) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

/** Every attempt for one claim, newest first. */
export const ClaimItSubmissionHistory: React.FC<{ submissions: ClaimItSubmissionRow[] }> = ({ submissions }) => {
  if (!submissions.length) {
    return <Hint>This claim has not been sent to CLAIM-it yet.</Hint>;
  }
  return (
    <ol className="space-y-3">
      {submissions.map((row) => (
        <li key={row.id} className="border border-[var(--border-color)] p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
            <ClaimItOutcomeBadge outcome={row.outcome} />
            <span>Attempt {row.attemptNo}</span>
            <span>{when(row.createdAt)}</span>
            {row.submittedBy ? <span>by {row.submittedBy}</span> : null}
            {row.responseMs != null ? <span>{row.responseMs} ms</span> : null}
          </div>
          <ClaimItIssues issues={row.issues} />
          {row.reportSummary?.transportError ? (
            <p className="text-[12px] text-[var(--text-secondary)] mt-1">
              The request went out but no import report came back: {row.reportSummary.transportError}
            </p>
          ) : null}
          {row.reportSummary && (() => {
            const isBatchAttempt = Boolean(row.batchId);
            const passed = isBatchAttempt ? (row.outcome === 'passed' ? 1 : 0) : Math.max(row.reportSummary.passedClaims ?? 0, row.outcome === 'passed' ? 1 : 0);
            const warned = isBatchAttempt ? (row.outcome === 'warned' ? 1 : 0) : Math.max(row.reportSummary.warnedClaims ?? 0, row.outcome === 'warned' ? 1 : 0);
            const failed = isBatchAttempt ? (row.outcome === 'error' ? 1 : 0) : Math.max(row.reportSummary.failedClaims ?? 0, row.outcome === 'error' ? 1 : 0);
            const volume = isBatchAttempt ? 1 : (row.reportSummary.totalVolume ?? 1);
            const totalCost = isBatchAttempt
              ? (row.payerCost == null ? null : Number(row.payerCost))
              : (row.reportSummary.totalCost ?? (row.payerCost == null ? null : Number(row.payerCost)));
            return (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    ['Passed', passed],
                    ['Warnings', warned],
                    ['Failed', failed],
                    ['Volume', volume],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-md border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-[var(--text-secondary)]">{label}</div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">{value}</div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                  {totalCost != null ? <span>Total CLAIM-it cost: <b className="text-[var(--text-primary)]">GHS {money(String(totalCost))}</b></span> : null}
                  {row.reportSummary.claimCostDifference != null ? <span>Cost difference: <b className="text-[var(--text-primary)]">GHS {money(String(row.reportSummary.claimCostDifference))}</b></span> : null}
                  {row.reportSummary.timeTaken ? <span>Processing time: {row.reportSummary.timeTaken}</span> : null}
                  {row.reportSummary.reportDate ? <span>Report: {row.reportSummary.reportDate}</span> : null}
                </div>
                {(row.reportSummary.importMode || row.reportSummary.importOption) && (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {row.reportSummary.importMode ? `Import mode: ${row.reportSummary.importMode}` : ''}
                    {row.reportSummary.importMode && row.reportSummary.importOption ? ' · ' : ''}
                    {row.reportSummary.importOption ? `Import option: ${row.reportSummary.importOption}` : ''}
                  </p>
                )}
                {row.reportSummary.rawResponse && (
                  <details className="rounded-md border border-[var(--border-color)] p-2">
                    <summary className="cursor-pointer text-[12px] font-medium text-[var(--accent)]">View original CLAIM-it report</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--bg-main)] p-2 text-[11px] text-[var(--text-primary)]">{row.reportSummary.rawResponse}</pre>
                    <button type="button" className="mt-2 text-[11px] font-medium text-[var(--accent)]"
                      onClick={() => { void navigator.clipboard?.writeText(row.reportSummary?.rawResponse || ''); }}>
                      Copy original report
                    </button>
                  </details>
                )}
              </div>
            );
          })()}
        </li>
      ))}
    </ol>
  );
};

/** Claims the backend would not put on the wire, each with the field that stops it. */
export const ClaimItHeldBack: React.FC<{ held: ClaimItBlockedClaim[] }> = ({ held }) => {
  if (!held.length) return null;
  return (
    <div className="mt-3">
      <p className="text-[12px] font-medium text-amber-800">
        Not sent — {held.length} {held.length === 1 ? 'claim is' : 'claims are'} not ready:
      </p>
      <ul className="mt-1 space-y-2">
        {held.map((claim) => (
          <li key={claim.claimId} className="text-[12px] border border-[var(--icon-yellow-text)] bg-[var(--icon-yellow-bg)] p-2">
            <span className="font-medium text-[var(--text-primary)]">{claim.claimNumber}</span>
            <ul className="mt-0.5 list-disc pl-5 text-[var(--text-secondary)]">
              {claim.reasons.map((reason, index) => (
                <li key={`${reason.field ?? 'claim'}-${index}`}>
                  {reason.field ? <span className="font-medium">{reason.field}: </span> : null}
                  {reason.message ?? 'Not ready to send.'}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** The only note a screen shows when sending cannot happen, so the operator knows what to change. */
export const ClaimItStatusNote: React.FC<{ status: ClaimItStatus | null }> = ({ status }) => {
  if (!status) return null;
  if (status.configured && status.enabled) return null;
  return <Hint>{status.message}</Hint>;
};

/** One line per claim answered, straight out of a batch import report. */
export const ClaimItBatchOutcomes: React.FC<{
  results: Array<{ claimNumber: string; outcome: ClaimItOutcome; errors: ClaimItIssue[]; warnings: ClaimItIssue[]; cost: string | null; message: string }>;
}> = ({ results }) => (
  <ul className="mt-3 space-y-2">
    {results.map((row) => (
      <li key={row.claimNumber} className="border border-[var(--border-color)] p-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
          <ClaimItOutcomeBadge outcome={row.outcome} />
          <span className="font-medium text-[var(--text-primary)]">{row.claimNumber}</span>
          {row.cost != null ? <span className="text-[var(--text-secondary)]">CLAIM-it cost {money(row.cost)}</span> : null}
        </div>
        <ClaimItIssues issues={[...row.errors, ...row.warnings]} />
      </li>
    ))}
  </ul>
);

/** Batch-level rendering of the same overview and validation detail shown by CLAIM-it. */
export const ClaimItBatchReport: React.FC<{
  summary?: ClaimItReportCounters | null;
  totals?: { passed?: number; warned?: number; failed?: number; unknown?: number; sent?: number } | null;
  results: Array<{
    claimNumber: string;
    outcome: ClaimItOutcome;
    errors: ClaimItIssue[];
    warnings: ClaimItIssue[];
    cost: string | null;
    initCost?: string | null;
    costDifference?: string | null;
    attemptNo?: number;
    payload?: ClaimItSubmissionPayload | null;
  }>;
}> = ({ summary, totals, results }) => {
  const passed = summary?.passedClaims ?? totals?.passed ?? results.filter((row) => row.outcome === 'passed').length;
  const warned = summary?.warnedClaims ?? totals?.warned ?? results.filter((row) => row.outcome === 'warned').length;
  const failed = summary?.failedClaims ?? totals?.failed ?? results.filter((row) => row.outcome === 'error').length;
  const volume = summary?.totalVolume ?? totals?.sent ?? results.length;
  const reportMoney = (value?: number | null) => value == null ? '—' : money(String(value));
  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-semibold text-[var(--text-primary)]">CLAIM-it import report</h5>
        {summary?.reportDate ? <span className="text-[11px] text-[var(--text-secondary)]">{summary.reportDate}</span> : null}
      </div>
      {(summary?.importMode || summary?.importOption) ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
          {summary.importMode ? <span>Import mode: {summary.importMode}</span> : null}
          {summary.importOption ? <span>Import option: {summary.importOption}</span> : null}
        </div>
      ) : null}
      {summary?.monthSummaries?.length ? (
        <div className="overflow-x-auto border border-[var(--border-color)] rounded-md">
          <table className="min-w-full text-[11px]">
            <thead className="bg-[var(--bg-muted)] text-[var(--text-secondary)]">
              <tr>
                <th className="p-2 text-left">Claim month</th>
                <th className="p-2 text-right">Passed</th>
                <th className="p-2 text-right">Warning</th>
                <th className="p-2 text-right">Failed</th>
                <th className="p-2 text-right">Volume</th>
                <th className="p-2 text-right">Cost (GHS)</th>
                <th className="p-2 text-right">Updated cost diff. (GHS)</th>
              </tr>
            </thead>
            <tbody>
              {summary.monthSummaries.map((month) => (
                <tr key={month.claimMonth} className="border-t border-[var(--border-color)]">
                  <td className="p-2 text-[var(--text-primary)]">{month.claimMonth}</td>
                  <td className="p-2 text-right">{month.passedClaims.toLocaleString()}</td>
                  <td className="p-2 text-right">{month.warnedClaims.toLocaleString()}</td>
                  <td className="p-2 text-right">{month.failedClaims.toLocaleString()}</td>
                  <td className="p-2 text-right">{month.totalVolume.toLocaleString()}</td>
                  <td className="p-2 text-right">{money(String(month.totalCost))}</td>
                  <td className="p-2 text-right">{money(String(month.updatedCostDiff))}</td>
                </tr>
              ))}
              <tr className="border-t border-[var(--border-color)] font-semibold">
                <td className="p-2">Totals</td>
                <td className="p-2 text-right">{passed.toLocaleString()}</td>
                <td className="p-2 text-right">{warned.toLocaleString()}</td>
                <td className="p-2 text-right">{failed.toLocaleString()}</td>
                <td className="p-2 text-right">{volume.toLocaleString()}</td>
                <td className="p-2 text-right">{reportMoney(summary.totalCost)}</td>
                <td className="p-2 text-right">{reportMoney(summary.totalUpdatedCostDiff)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {[
            ['Passed', passed],
            ['Warning', warned],
            ['Failed', failed],
            ['Total volume', volume],
            ['Total cost (GHS)', reportMoney(summary?.totalCost)],
            ['Updated cost diff. (GHS)', reportMoney(summary?.totalUpdatedCostDiff)],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-md border border-[var(--border-color)] p-2">
              <div className="text-[10px] text-[var(--text-secondary)]">{label}</div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">{value}</div>
            </div>
          ))}
        </div>
      )}
      <div className="overflow-x-auto border border-[var(--border-color)] rounded-md">
        <table className="min-w-full text-[11px]">
          <thead className="bg-[var(--bg-muted)] text-[var(--text-secondary)]">
            <tr>
              <th className="p-2 text-left">Claim ID</th>
              <th className="p-2 text-left">Outcome</th>
              <th className="p-2 text-right">Cost (GHS)</th>
              <th className="p-2 text-right">Init. cost (GHS)</th>
              <th className="p-2 text-right">Diff. (GHS)</th>
              <th className="p-2 text-left">Details</th>
            </tr>
          </thead>
          <tbody>
            {results.map((row) => (
              <tr key={row.claimNumber} className="border-t border-[var(--border-color)] align-top">
                <td className="p-2 font-medium text-[var(--text-primary)] whitespace-nowrap">{row.claimNumber}</td>
                <td className="p-2"><ClaimItOutcomeBadge outcome={row.outcome} /></td>
                <td className="p-2 text-right">{money(row.cost)}</td>
                <td className="p-2 text-right">{money(row.initCost)}</td>
                <td className="p-2 text-right">{money(row.costDifference)}</td>
                <td className="p-2 min-w-[260px]">
                  <ClaimItIssues issues={[...row.errors, ...row.warnings]} />
                  {!row.errors.length && !row.warnings.length ? <span className="text-[var(--text-secondary)]">—</span> : null}
                  {row.payload ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[var(--accent)] font-medium">Claim details</summary>
                      <div className="mt-2 space-y-2 text-[11px] text-[var(--text-secondary)]">
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                          <span>Member No: <b className="text-[var(--text-primary)]">{row.payload.memberNo}</b></span>
                          <span>CCC: <b className="text-[var(--text-primary)]">{row.payload.claimCheckCode}</b></span>
                          <span>Member: <b className="text-[var(--text-primary)]">{row.payload.surname} {row.payload.otherNames}</b></span>
                          <span>Gender: <b className="text-[var(--text-primary)]">{row.payload.gender || '—'}</b></span>
                          <span>DOB: <b className="text-[var(--text-primary)]">{row.payload.dateOfBirth || '—'}</b></span>
                          <span>Folder No: <b className="text-[var(--text-primary)]">{row.payload.hospitalRecNo || '—'}</b></span>
                          <span>ToS: <b className="text-[var(--text-primary)]">{row.payload.typeOfService}</b></span>
                          <span>ToA: <b className="text-[var(--text-primary)]">{row.payload.typeOfAttendance}</b></span>
                          <span>Outcome: <b className="text-[var(--text-primary)]">{row.payload.serviceOutcome}</b></span>
                          <span>Principal GDRG: <b className="text-[var(--text-primary)]">{row.payload.principalGDRG || '—'}</b></span>
                          <span>Physician ID: <b className="text-[var(--text-primary)]">{row.payload.physicianID || '—'}</b></span>
                          <span>Pharmacy: <b className="text-[var(--text-primary)]">{row.payload.includesPharmacy === '1' ? 'Yes' : 'No'}</b></span>
                        </div>
                        <div>Dates of service: <b className="text-[var(--text-primary)]">{row.payload.dateOfService.join(', ') || '—'}</b></div>
                        <div>Specialties: <b className="text-[var(--text-primary)]">{row.payload.specialtyAttended.join(', ') || '—'}</b></div>
                        {row.payload.diagnosis.length > 0 ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] mb-1">Diagnoses</div>
                            <ul className="list-disc pl-4">{row.payload.diagnosis.map((d, index) => <li key={index}>{d.gdrgCode} · {d.icd10} {d.diagnosis}</li>)}</ul>
                          </div>
                        ) : null}
                        {row.payload.medicine.length > 0 ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] mb-1">Medicines</div>
                            <ul className="list-disc pl-4">{row.payload.medicine.map((m, index) => <li key={index}>{m.medicineCode} · {m.prescription?.unparsed || '—'} · Qty {m.dispensedQty} · {m.serviceDate}</li>)}</ul>
                          </div>
                        ) : null}
                        {row.payload.investigation.length > 0 ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] mb-1">Investigations</div>
                            <ul className="list-disc pl-4">{row.payload.investigation.map((item, index) => <li key={index}>{item.gdrgCode} · {item.serviceDate}</li>)}</ul>
                          </div>
                        ) : null}
                        {row.payload.procedure.length > 0 ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)] mb-1">Procedures</div>
                            <ul className="list-disc pl-4">{row.payload.procedure.map((item, index) => <li key={index}>{item.gdrgCode} · {item.icd10} {item.diagnosis} · {item.serviceDate}</li>)}</ul>
                          </div>
                        ) : null}
                      </div>
                    </details>
                  ) : null}
                </td>
              </tr>
            ))}
            {!results.length ? <tr><td colSpan={6} className="p-3 text-center text-[var(--text-secondary)]">No claim-level results in this submission attempt.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
};
