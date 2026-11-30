// src/components/theatre/ProcedureNotes.tsx
//
// Attributed notes for the procedure record. Each narrative field keeps its plain-text
// value (used by completion checks and existing readers) plus the entries behind it.

import React, { useState } from 'react';
import { Edit, Plus, Save, X } from 'lucide-react';

export interface NoteEntry {
  author: string;
  authorId?: string | null;
  date: string;
  text: string;
  editedBy?: string;
  editedById?: string | null;
  editedAt?: string;
}

export type NoteLogs = Record<string, { entries: NoteEntry[]; summary: string }>;

/** The server limits each narrative field to this length. */
export const NOTE_LIMIT = 10000;

const when = (date?: string) =>
  date ? new Date(date).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '';

/** Entries behind a field. Text saved without entries (or changed elsewhere) is kept as one entry. */
export const readNotes = (value: string, logs: NoteLogs | undefined, key: string): NoteEntry[] => {
  if (!String(value || '').trim()) return [];
  const log = logs?.[key];
  return log && log.summary === value && Array.isArray(log.entries) && log.entries.length
    ? log.entries
    : [{ author: 'Previously recorded', date: '', text: value }];
};

/** The field value carries every entry, so a later note never replaces an earlier one. */
export const composeNotes = (entries: NoteEntry[]) => entries.length === 1
  ? entries[0].text
  : entries.map((entry) => `${[when(entry.date), entry.author].filter(Boolean).join(', ')}: ${entry.text}`).join('\n\n');

export const NoteField: React.FC<{
  label: string;
  entries: NoteEntry[];
  editable: boolean;
  onAdd: () => void;
  onEdit: (index: number) => void;
}> = ({ label, entries, editable, onAdd, onEdit }) => (
  <section aria-label={label} className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-color)]">
    <header className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-1.5">
      <h4 className="text-xs font-semibold text-[var(--text-primary)]">{label}</h4>
      {editable && (
        <button type="button" onClick={onAdd} aria-label={`Add note: ${label}`}
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--icon-purple-text)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90">
          <Plus className="h-3 w-3" /> Add note
        </button>
      )}
    </header>
    {entries.length === 0 ? (
      <p className="px-3 py-2 text-xs text-[var(--text-tertiary)]">No note recorded.</p>
    ) : (
      <ul className="divide-y divide-[var(--border-color)]">
        {entries.map((entry, index) => (
          <li key={`${entry.date}-${index}`} className="px-3 py-2">
            <div className="flex items-center gap-2 text-[11px]">
              <strong className="text-[var(--icon-purple-text)]">{entry.author}</strong>
              <span className="text-[var(--text-secondary)]">{when(entry.date)}</span>
              {editable && (
                <button type="button" onClick={() => onEdit(index)} aria-label={`Edit note ${index + 1}: ${label}`}
                  className="ml-auto rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-main)]">
                  <Edit className="h-3 w-3" />
                </button>
              )}
            </div>
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--text-primary)]">{entry.text}</p>
            {entry.editedBy && (
              <p className="mt-0.5 text-[10px] text-[var(--text-tertiary)]">Edited by {entry.editedBy} {when(entry.editedAt)}</p>
            )}
          </li>
        ))}
      </ul>
    )}
  </section>
);

/** Stays open, with the text intact, if saving fails. */
export const NoteModal: React.FC<{
  title: string;
  initialText: string;
  authorName: string;
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}> = ({ title, initialText, authorName, onSave, onClose }) => {
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(text.trim());
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label={title}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] px-5 py-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">{title}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--bg-main)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">
          <textarea autoFocus value={text} onChange={(event) => setText(event.target.value)} rows={12}
            maxLength={NOTE_LIMIT} aria-label={title} placeholder="Type the note…"
            className="w-full resize-y rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)]" />
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Your name and the time are recorded with this note: <strong>{authorName}</strong></p>
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--border-color)] px-5 py-3">
          <button type="button" onClick={onClose} disabled={saving}
            className="rounded-lg border border-[var(--border-color)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)]">Cancel</button>
          <button type="button" onClick={save} disabled={saving || !text.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--icon-purple-text)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save note'}
          </button>
        </div>
      </div>
    </div>
  );
};