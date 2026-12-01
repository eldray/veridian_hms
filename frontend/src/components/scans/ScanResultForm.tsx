import { formatDate } from '../../utils/dateFormat';
// src/components/scans/ScanResultForm.tsx — template-driven + custom fields
import React, { useState, useRef, useMemo } from 'react';
import {
  X, Upload, Image as ImageIcon, Trash2, FileText, Plus,
} from 'lucide-react';
import { useToast } from '../../store/toastStore';
import { getScanDisplayName, humanScanModality } from '../../utils/scan';

interface ScanResultFormProps {
  scan: any;
  onSaveResult: (scanId: string, resultData: any) => Promise<void>;
  onClose: () => void;
  saving: boolean;
}

interface TemplateField {
  fieldName: string;
  fieldType: 'text' | 'textarea' | 'select' | 'number' | 'date' | 'checkbox';
  label: string;
  options?: string[];
  unit?: string;
  referenceRange?: string;
}

interface CustomField {
  id: string;
  fieldName: string;
  label: string;
  value: string;
}

// ── Resolve the resultTemplate from wherever it lives on the scan ──────────
const resolveResultTemplate = (scan: any): TemplateField[] => {
  const candidates = [
    scan?.ScanTemplate?.resultTemplate,
    scan?.ServiceCatalog?.ScanTemplate?.resultTemplate,
    scan?.ServiceCatalog?.metadata?.resultTemplate,
    scan?.resultTemplate,
    scan?.template?.resultTemplate,
  ];
  for (const c of candidates) {
    if (Array.isArray(c) && c.length > 0) return c as TemplateField[];
  }
  return [];
};

// ── Load previously-saved values for this scan ──────────────────────────────
const resolveSavedValues = (scan: any): Record<string, any> => {
  let r = scan?.result;
  // Structured template results are stored as JSON text because Scan.result
  // is a nullable Prisma String column. Keep legacy plain-text results intact.
  if (typeof r === 'string' && r.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(r);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) r = parsed;
    } catch {
      // A normal free-text report may begin with "{". Treat invalid JSON as text.
    }
  }
  if (r && typeof r === 'object' && r.values && typeof r.values === 'object') {
    return r.values;
  }
  if (r && typeof r === 'object' && !Array.isArray(r)) {
    const out: Record<string, any> = {};
    Object.keys(r).forEach((k) => { out[k] = r[k]; });
    return out;
  }
  return {};
};

export const ScanResultForm: React.FC<ScanResultFormProps> = ({
  scan,
  onSaveResult,
  onClose,
  saving,
}) => {
  const { error: toastError } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const template = useMemo(() => resolveResultTemplate(scan), [scan]);
  const hasTemplate = template.length > 0;

  // 🔧 FIXED: Detect whether the template already declares these fields, so we
  // don't render duplicate inputs for them in the footer sections.
  const templateHasImpression = useMemo(
    () => template.some((f) => f.fieldName.toLowerCase() === 'impression'),
    [template]
  );
  const templateHasComment = useMemo(
    () => template.some((f) => f.fieldName.toLowerCase() === 'comment'),
    [template]
  );
  const templateHasNotes = useMemo(
    () =>
      template.some((f) =>
        ['notes', 'additional_notes', 'additionalnotes'].includes(f.fieldName.toLowerCase())
      ),
    [template]
  );

  const [values, setValues] = useState<Record<string, any>>(() => resolveSavedValues(scan));
  const [impression, setImpression] = useState<string>(scan?.impression || '');
  const [notes, setNotes] = useState<string>(scan?.notes || '');
  const [findingsText, setFindingsText] = useState<string>(
    typeof scan?.findings === 'string' ? scan.findings : ''
  );
  const [images, setImages] = useState<File[]>([]);
  const [existingImageUrls, setExistingImageUrls] = useState<string[]>(scan?.imageUrls || []);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  const [customFields, setCustomFields] = useState<CustomField[]>(() => {
    const saved = resolveSavedValues(scan);
    return Object.entries(saved)
      .filter(([key]) => key.startsWith('custom_') && !key.endsWith('__label'))
      .map(([key, value]) => ({
        id: key,
        fieldName: key,
        label: (saved as any)[`${key}__label`] || 'Additional Finding',
        value: String(value ?? ''),
      }));
  });

  const setValue = (fieldName: string, v: any) =>
    setValues((prev) => ({ ...prev, [fieldName]: v }));

  // ── Custom field handlers ────────────────────────────────────────────────
  const addCustomField = () => {
    const ts = Date.now();
    const fieldName = `custom_${ts}`;
    setCustomFields((prev) => [
      ...prev,
      { id: fieldName, fieldName, label: '', value: '' },
    ]);
  };

  const updateCustomField = (id: string, patch: Partial<CustomField>) => {
    setCustomFields((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...patch } : f))
    );
  };

  const removeCustomField = (id: string) => {
    setCustomFields((prev) => prev.filter((f) => f.id !== id));
  };

  // ── Image upload ────────────────────────────────────────────────────────
  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length + images.length + existingImageUrls.length > 10) {
      toastError('Too many images', 'Maximum 10 images per scan result, including existing images');
      e.target.value = '';
      return;
    }
    const oversized = files.find((file) => file.size > 20 * 1024 * 1024);
    if (oversized) {
      toastError('Image too large', `${oversized.name} exceeds the 20 MB limit`);
      e.target.value = '';
      return;
    }
    const newPreviews = files.map((f) => URL.createObjectURL(f));
    setImagePreviews((p) => [...p, ...newPreviews]);
    setImages((p) => [...p, ...files]);
    e.target.value = '';
  };

  const removeExistingImage = (index: number) => {
    setExistingImageUrls((p) => p.filter((_, i) => i !== index));
  };

  const removeNewImage = (index: number) => {
    const preview = imagePreviews[index];
    if (preview) URL.revokeObjectURL(preview);
    setImagePreviews((p) => p.filter((_, i) => i !== index));
    setImages((p) => p.filter((_, i) => i !== index));
  };

  const uploadImages = async (): Promise<string[]> => {
    if (images.length === 0) return [];
    const token = localStorage.getItem('auth_token');
    if (!token) throw new Error('Your session has expired. Sign in again to upload images.');

    const formData = new FormData();
    images.forEach((img) => formData.append('images', img));

    const res = await fetch(`${import.meta.env.VITE_API_URL || '/api'}/encounters/scans/${scan.id}/upload-images`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Image upload failed');
    }
    return data.data?.imageUrls || [];
  };

  // ── Submit ──────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    setUploading(true);
    try {
      const uploaded = await uploadImages();
      const allImages = [...existingImageUrls, ...uploaded];

      const mergedValues: Record<string, any> = { ...values };
      customFields.forEach((f) => {
        if (!f.label.trim()) return;
        mergedValues[f.fieldName] = f.value;
        mergedValues[`${f.fieldName}__label`] = f.label.trim();
      });

      // 🔧 FIXED: If the template already carries the impression/comment, read
      // it from values so the top-level `impression` column stays in sync with
      // what the user typed inside the template row.
      const effectiveImpression = templateHasImpression
        ? String(mergedValues['impression'] ?? '')
        : impression;

      const payload: any = {
        imageUrls: allImages,
        status: 'completed',
        completedAt: new Date().toISOString(),
        impression: effectiveImpression || null,
        notes: notes || null,
      };

      if (hasTemplate) {
        payload.result = {
          templateId: scan?.ServiceCatalog?.code || scan?.scanType || 'scan',
          values: mergedValues,
        };

        const summaryLines = template
          .filter((f) => {
            const v = mergedValues[f.fieldName];
            return v !== undefined && v !== null && String(v).trim() !== '';
          })
          .map((f) => `${f.label}: ${mergedValues[f.fieldName]}`);
        const customLines = customFields
          .filter((f) => f.label.trim() && f.value.trim())
          .map((f) => `${f.label}: ${f.value}`);
        payload.findings = [...summaryLines, ...customLines].join('\n');
      } else {
        payload.findings = findingsText;
        payload.result = notes || null;
      }

      await onSaveResult(scan.id, payload);
    } catch (err: any) {
      toastError('Save failed', err?.message || 'Could not save scan result');
    } finally {
      setUploading(false);
    }
  };

  // ── Template field renderer ─────────────────────────────────────────────
  const renderInput = (field: TemplateField) => {
    const baseCls =
      'w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg ' +
      'text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)]';

    const val = values[field.fieldName] ?? '';

    switch (field.fieldType) {
      case 'textarea':
        return (
          <textarea
            value={val}
            onChange={(e) => setValue(field.fieldName, e.target.value)}
            rows={2}
            className={`${baseCls} resize-none`}
            placeholder={`Enter ${field.label.toLowerCase()}…`}
          />
        );
      case 'select':
        return (
          <select
            value={val}
            onChange={(e) => setValue(field.fieldName, e.target.value)}
            className={baseCls}
          >
            <option value="">-- Select --</option>
            {(field.options || []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        );
      case 'number':
        return (
          <input
            type="number"
            step="any"
            value={val}
            onChange={(e) => setValue(field.fieldName, e.target.value)}
            className={baseCls}
          />
        );
      case 'date':
        return (
          <input
            type="date"
            value={val}
            onChange={(e) => setValue(field.fieldName, e.target.value)}
            className={baseCls}
          />
        );
      case 'checkbox':
        return (
          <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={!!val}
              onChange={(e) => setValue(field.fieldName, e.target.checked)}
              className="rounded border-[var(--border-color)]"
            />
            {field.label}
          </label>
        );
      default:
        return (
          <input
            type="text"
            value={val}
            onChange={(e) => setValue(field.fieldName, e.target.value)}
            className={baseCls}
          />
        );
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="relative bg-[var(--bg-card)] rounded-xl shadow-xl max-w-6xl w-full max-h-[92vh] overflow-hidden flex flex-col border border-[var(--border-color)]">

          {/* Header */}
          <div className="px-5 py-4 border-b border-[var(--border-color)] bg-[var(--bg-card)] flex items-start justify-between gap-4 flex-shrink-0">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] flex items-center justify-center flex-shrink-0"><FileText className="w-5 h-5" /></div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--text-tertiary)]">Radiology report</p>
                <h2 className="font-bold text-base text-[var(--text-primary)] leading-snug">{getScanDisplayName(scan)}</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1">Record the study findings, conclusion and any supporting images.</p>
              </div>
            </div>
            <button onClick={onClose} aria-label="Close result entry" className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-main)] flex-shrink-0"><X className="w-4 h-4" /></button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4" style={{ scrollbarWidth: 'thin' }}>

            {/* Scan meta strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'Modality', value: humanScanModality(scan) },
                { label: 'Body part', value: scan?.bodyPart || '—' },
                { label: 'Requested', value: scan?.requestedAt ? formatDate(scan.requestedAt) : '—' },
                { label: 'Priority', value: String(scan?.priority || 'routine').toUpperCase() },
              ].map(item => (
                <div key={item.label} className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">{item.label}</p>
                  <p className="mt-1 text-xs font-semibold text-[var(--text-primary)]">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start">
              <div className="min-w-0 space-y-4">
            {/* ── TEMPLATE-DRIVEN FIELDS ────────────────────────────────── */}
            {hasTemplate ? (
              <div className="border border-[var(--border-color)] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-color)] bg-[var(--bg-main)]">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Examination findings</h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">Complete the fields relevant to this imaging study.</p>
                </div>
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {template.map((field) => {
                    const isWide = field.fieldType === 'textarea';
                    return (
                      <div
                        key={field.fieldName}
                        className={isWide ? 'sm:col-span-2 min-w-0' : 'min-w-0'}
                      >
                        {field.fieldType === 'checkbox' ? (
                          renderInput(field)
                        ) : (
                          <>
                            <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1.5">
                              {field.label}
                              {field.referenceRange && (
                                <span className="text-[10px] text-[var(--text-tertiary)] font-normal">
                                  ({field.referenceRange})
                                </span>
                              )}
                            </label>
                            <div>{renderInput(field)}</div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)] mb-2">
                  Findings
                </label>
                <textarea
                  value={findingsText}
                  onChange={(e) => setFindingsText(e.target.value)}
                  rows={6}
                  className="w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] resize-none"
                  placeholder="Describe radiological findings…"
                />
              </div>
            )}

            {/* ── ADDITIONAL FINDINGS (custom fields) ───────────────────── */}
            <div className="border border-[var(--border-color)] rounded-lg overflow-hidden">
              <div className="bg-[var(--bg-main)] px-4 py-2 border-b border-[var(--border-color)] flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider">
                  Additional Findings
                </span>
                <button
                  type="button"
                  onClick={addCustomField}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold
                    bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]
                    hover:opacity-90 transition-all"
                >
                  <Plus className="w-3 h-3" />
                  Add Field
                </button>
              </div>

              <div className="p-4 space-y-2">
                {customFields.length === 0 ? (
                  <p className="text-xs text-[var(--text-tertiary)] text-center py-2">
                    Click <strong>Add Field</strong> above to record a finding not covered by the template.
                  </p>
                ) : (
                  customFields.map((field) => (
                    <div
                      key={field.id}
                      className="grid grid-cols-1 sm:grid-cols-[200px_1fr_auto] gap-2 items-start"
                    >
                      <input
                        type="text"
                        value={field.label}
                        onChange={(e) => updateCustomField(field.id, { label: e.target.value })}
                        placeholder="Field name (e.g. Spleen, Free Fluid)"
                        className="w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)]"
                      />
                      <textarea
                        rows={2}
                        value={field.value}
                        onChange={(e) => updateCustomField(field.id, { value: e.target.value })}
                        placeholder="Enter findings for this field…"
                        className="w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] resize-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeCustomField(field.id)}
                        className="p-2 rounded-lg text-[var(--icon-red-text)] hover:bg-[var(--icon-red-bg)] transition-all self-start"
                        title="Remove this field"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

              </div>
              <div className="min-w-0 space-y-4">
            {/* Image upload */}
            <div>
              <div className="flex items-center justify-between gap-3 mb-2">
                <div><h3 className="text-sm font-semibold text-[var(--text-primary)]">Study images</h3><p className="text-[11px] text-[var(--text-secondary)]">Attach up to 10 supporting images (20 MB each).</p></div>
                <span className="text-[10px] font-medium text-[var(--text-tertiary)]">{existingImageUrls.length + imagePreviews.length}/10 attached</span>
              </div>
              <div onClick={() => fileInputRef.current?.click()} className="border border-dashed border-[var(--border-color)] rounded-xl p-4 text-center cursor-pointer bg-[var(--bg-main)] hover:border-[var(--icon-cyan-text)] hover:bg-[var(--icon-cyan-bg)]/30 transition-colors">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleImageSelect}
                  className="hidden"
                />
                <div className="w-9 h-9 rounded-full bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] flex items-center justify-center mx-auto mb-2"><Upload className="w-4 h-4" /></div>
                <p className="text-xs font-semibold text-[var(--text-primary)]">Add study images</p><p className="text-[10px] text-[var(--text-tertiary)] mt-1">Choose image files from this device</p>
              </div>

              {(existingImageUrls.length + imagePreviews.length) > 0 && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {existingImageUrls.map((url, idx) => (
                    <div key={`existing-${idx}-${url}`} className="relative group">
                      <img src={url} alt={`Existing scan image ${idx + 1}`} className="w-full h-20 object-cover rounded-lg border border-[var(--border-color)]" />
                      <span className="absolute left-1 bottom-1 text-[9px] bg-black/60 text-white rounded px-1">Saved</span>
                      <button type="button" onClick={() => removeExistingImage(idx)} aria-label={`Remove saved image ${idx + 1}`} title="Remove image" className="absolute top-1 right-1 p-1 bg-[var(--icon-red-bg)] text-[var(--icon-red-text)] rounded-full opacity-100 sm:opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  ))}
                  {imagePreviews.map((preview, idx) => (
                    <div key={`new-${idx}`} className="relative group">
                      <img src={preview} alt={`New scan image ${idx + 1}`} className="w-full h-20 object-cover rounded-lg border border-[var(--border-color)]" />
                      <span className="absolute left-1 bottom-1 text-[9px] bg-[var(--icon-cyan-text)]/80 text-white rounded px-1">New</span>
                      <button type="button" onClick={() => removeNewImage(idx)} aria-label={`Remove new image ${idx + 1}`} title="Remove image" className="absolute top-1 right-1 p-1 bg-[var(--icon-red-bg)] text-[var(--icon-red-text)] rounded-full opacity-100 sm:opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* ── STANDALONE IMPRESSION — only when template does NOT include one ─── */}
            {/* 🔧 FIXED: This block is skipped when the template already declares
                an `impression` field, avoiding the duplicate input you saw. */}
            {!templateHasImpression && (
              <div className="rounded-xl border border-[var(--icon-indigo-text)]/30 bg-[var(--icon-indigo-bg)]/40 p-4">
                <label className="block text-sm font-semibold text-[var(--icon-indigo-text)] mb-1.5">Impression / Conclusion</label>
                <p className="text-[11px] text-[var(--text-secondary)] mb-2">Summarise the key interpretation of the findings.</p>
                <textarea
                  value={impression}
                  onChange={(e) => setImpression(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] resize-none"
                  placeholder="Clinical impression based on findings…"
                />
              </div>
            )}

            {/* ── STANDALONE NOTES — only when template doesn't carry a notes field ─── */}
            {!templateHasNotes && (
              <div>
                <label className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5">Additional notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 text-sm bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] resize-none"
                  placeholder="Any additional comments…"
                />
              </div>
            )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-[var(--border-color)] bg-[var(--bg-card)] flex-shrink-0 sticky bottom-0">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-[var(--border-color)] rounded-lg hover:bg-[var(--bg-main)] transition-colors text-sm text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={saving || uploading}
              className="min-w-36 px-5 py-2 bg-[var(--icon-cyan-text)] text-white rounded-lg hover:opacity-90 transition-all text-sm font-semibold disabled:opacity-50"
            >
              {saving || uploading ? 'Saving…' : 'Save Results'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};