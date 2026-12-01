// src/components/medical-entries/ScanReportCard.tsx
//
// Read-only radiology report. Template-driven results are stored in Scan.result as JSON text
// ({ templateId, values }); labels, units and reference ranges come from the scan template.

import React, { useState } from 'react';
import { Scan as ScanIcon, Lock, X } from 'lucide-react';
import { getScanDisplayName, humanScanModality } from '../../utils/scan';
import { formatDateTime } from '../../utils/dateFormat';

interface ReportRow {
  key: string;
  label: string;
  value: string;
  unit?: string;
  reference?: string;
}

const text = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return Array.isArray(value) ? value.map(text).filter(Boolean).join(', ') : '';
  return String(value).trim();
};

const humanKey = (key: string) => key.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Splits the stored result into structured values (template reports) or plain text (older reports). */
const readResult = (result: unknown): { values: Record<string, unknown> | null; plain: string } => {
  let parsed: any = result;
  if (typeof parsed === 'string' && parsed.trim().startsWith('{')) {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return { values: null, plain: text(result) };
    }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const values = parsed.values && typeof parsed.values === 'object' ? parsed.values : parsed;
    return { values, plain: '' };
  }
  return { values: null, plain: text(parsed) };
};

const templateOf = (scan: any): any[] => [
  scan?.ScanTemplate?.resultTemplate,
  scan?.ServiceCatalog?.ScanTemplate?.resultTemplate,
  scan?.ServiceCatalog?.metadata?.resultTemplate,
  scan?.resultTemplate,
].find((candidate) => Array.isArray(candidate) && candidate.length > 0) || [];

const buildReport = (scan: any) => {
  const { values, plain } = readResult(scan.result);
  const template = templateOf(scan);
  const rows: ReportRow[] = [];
  let templateImpression = '';
  let comment = '';
  // The "Label: value" lines that the table, impression and notes already show.
  const shown: string[] = [];

  if (values) {
    const seen = new Set<string>();
    const add = (key: string, label: string, unit?: string, reference?: string) => {
      seen.add(key);
      const value = text(values[key]);
      if (!value) return;
      shown.push(`${label}: ${String(values[key])}`.trim());
      if (key.toLowerCase() === 'impression') templateImpression = value;
      else if (key.toLowerCase() === 'comment') comment = value;
      else rows.push({ key, label, value, unit, reference });
    };
    template.forEach((field: any) => add(field.fieldName, field.label || humanKey(field.fieldName), field.unit, field.referenceRange));
    // Values the template does not describe, including fields the radiographer added.
    Object.keys(values)
      .filter((key) => !seen.has(key) && !key.endsWith('__label') && key !== 'templateId')
      .forEach((key) => add(key, text(values[`${key}__label`]) || humanKey(key)));
  }

  const impression = text(scan.impression) || templateImpression;
  // For template reports `findings` normally repeats the structured values. Keep it whenever it
  // holds anything else, so that no saved report text is hidden.
  const saved = text(scan.findings);
  const extra = [...shown].sort((a, b) => b.length - a.length)
    .reduce((rest, line) => rest.split(line).join(''), saved).trim();
  const findings = rows.length > 0 ? (extra ? saved : '') : saved || plain;
  const notes = [comment, text(scan.notes), rows.length === 0 && plain !== findings ? plain : '']
    .filter((entry, index, all) => entry && entry !== findings && entry !== impression && all.indexOf(entry) === index);
  return { rows, impression, findings, notes };
};

const Block: React.FC<{ title: string; children: React.ReactNode; accent?: boolean }> = ({ title, children, accent }) => (
  <section className={`rounded-lg border px-3 py-2 ${accent
    ? 'border-[var(--icon-cyan-text)] bg-[var(--icon-cyan-bg)]'
    : 'border-[var(--border-color)]'}`}>
    <h5 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">{title}</h5>
    <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--text-primary)]">{children}</div>
  </section>
);

export const ScanReportCard: React.FC<{
  scan: any;
  /** Buttons shown in the header (print, send, edit). Without them the card is read-only and shows a lock. */
  actions?: React.ReactNode;
}> = ({ scan, actions }) => {
  const [preview, setPreview] = useState<string | null>(null);
  const { rows, impression, findings, notes } = buildReport(scan);
  const images: string[] = Array.isArray(scan.imageUrls) ? scan.imageUrls : [];
  const hasUnit = rows.some((row) => row.unit);
  const hasReference = rows.some((row) => row.reference);
  const reportedBy = scan.User_Scan_performedByIdToUser?.fullName || scan.user_Scan_performedByIdToUser?.fullName;
  const requestedBy = scan.User_Scan_createdByIdToUser?.fullName || scan.user_Scan_createdByIdToUser?.fullName;
  const meta = [
    humanScanModality(scan) !== '—' ? humanScanModality(scan) : '',
    scan.bodyPart,
    scan.completedAt ? `Completed ${formatDateTime(scan.completedAt)}` : '',
    reportedBy ? `Reported by ${reportedBy}` : '',
    requestedBy ? `Requested by ${requestedBy}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <article className="overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
      <header className="flex items-start gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2">
        <ScanIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--icon-cyan-text)]" />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-bold text-[var(--text-primary)]">{getScanDisplayName(scan)}</h4>
          <p className="text-[11px] text-[var(--text-secondary)]">{meta}</p>
          {scan.description && scan.description !== getScanDisplayName(scan) && (
            <p className="text-[11px] text-[var(--text-secondary)]">Request: {scan.description}</p>
          )}
        </div>
        {actions ? (
          <div className="flex flex-shrink-0 items-center gap-1">{actions}</div>
        ) : (
          <span title="Completed reports are locked. Use the documented clinical correction workflow."
            className="flex items-center gap-1 text-[10px] font-semibold text-[var(--text-secondary)]">
            <Lock className="h-3 w-3" /> Locked
          </span>
        )}
      </header>
      <div className="flex flex-wrap items-start gap-3 p-3">
        <div className="min-w-0 flex-[999_1_320px] space-y-2">
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-color)]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-main)] text-[var(--text-secondary)]">
                <tr>
                  <th className="w-1/4 px-2.5 py-1.5 font-semibold">Finding</th>
                  <th className="w-1/2 px-2.5 py-1.5 font-semibold">Result</th>
                  {hasUnit && <th className="px-2.5 py-1.5 font-semibold">Unit</th>}
                  {hasReference && <th className="px-2.5 py-1.5 font-semibold">Reference</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {rows.map((row) => (
                  <tr key={row.key} className="align-top">
                    <th scope="row" className="px-2.5 py-1.5 font-medium text-[var(--text-secondary)]">{row.label}</th>
                    <td className="whitespace-pre-wrap break-words px-2.5 py-1.5 font-semibold text-[var(--text-primary)]">{row.value}</td>
                    {hasUnit && <td className="px-2.5 py-1.5 text-[var(--text-secondary)]">{row.unit || '—'}</td>}
                    {hasReference && <td className="px-2.5 py-1.5 text-[var(--text-secondary)]">{row.reference || '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {findings && <Block title="Findings">{findings}</Block>}
        {impression && <Block title="Impression / Conclusion" accent>{impression}</Block>}
        {notes.length > 0 && <Block title="Notes">{notes.join('\n')}</Block>}
        {rows.length === 0 && !findings && !impression && notes.length === 0 && (
          <p className="text-xs text-[var(--text-secondary)]">No written report has been recorded.</p>
        )}
        </div>
        {images.length > 0 && (
          <div className="min-w-0 flex-[1_1_200px]">
            <h5 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Images ({images.length})</h5>
            <div className="flex flex-col gap-2">
              {images.map((url, index) => (
                <button key={`${url}-${index}`} type="button" onClick={() => setPreview(url)} aria-label={`Open image ${index + 1}`}
                  className="aspect-[4/3] w-full max-w-sm overflow-hidden rounded-lg border border-[var(--border-color)] bg-black hover:border-[var(--icon-cyan-text)]">
                  <img src={url} alt={`Scan attachment ${index + 1}`} className="h-full w-full object-contain" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {preview && (
        <div role="dialog" aria-modal="true" aria-label="Scan image" onClick={() => setPreview(null)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4">
          <button type="button" onClick={() => setPreview(null)} aria-label="Close image"
            className="absolute right-4 top-4 rounded-lg bg-[var(--bg-card)] p-2 text-[var(--text-primary)]">
            <X className="h-4 w-4" />
          </button>
          <img src={preview} alt="Scan attachment" onClick={(event) => event.stopPropagation()}
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain" />
        </div>
      )}
    </article>
  );
};