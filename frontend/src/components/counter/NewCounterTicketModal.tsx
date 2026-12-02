// src/components/counter/NewCounterTicketModal.tsx
//
// Opening a counter ticket only needs the customer named, so it is a pop-up over whatever
// the desk is on; the ticket page it lands on is where selling, ordering and billing happen.
// A walk-in gives a name and maybe an age or phone — nothing is invented for them, so no
// folder number or date of birth is fabricated here.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Store, UserPlus, X } from 'lucide-react';
import { useToast } from '../../store/toastStore';
import { Button, cn, INPUT, Segmented } from '../ui';
import { PatientAvatar } from '../patients/PatientAvatar';
import { createCounterTicket, searchCounterClients, searchCounterPatients } from '../../api';
import { describeApiError } from '../../utils/apiError';
import { identityOf, unwrap } from '../../utils/counterTicket';

type IdentityMode = 'new' | 'existing' | 'patient';

const MODES: { value: IdentityMode; label: string }[] = [
  { value: 'new', label: 'New name' },
  { value: 'existing', label: 'Returning' },
  { value: 'patient', label: 'Registered patient' },
];

const BLANK = { name: '', ageYears: '', phone: '', reason: '' };

const HINTS: Record<IdentityMode, string> = {
  new: 'Only the name is needed. No folder number or date of birth is made up for a walk-in.',
  existing: 'Finds a customer the counter has served before. Their visits stay in one history.',
  patient: 'Use this when the customer already has a folder, so the visit lands in the same history.',
};

export function NewCounterTicketModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();

  const [identityMode, setIdentityMode] = useState<IdentityMode>('new');
  const [form, setForm] = useState(BLANK);
  const [clientSearch, setClientSearch] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [clientMatches, setClientMatches] = useState<any[]>([]);
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [chosenClient, setChosenClient] = useState<any | null>(null);
  const [chosenPatient, setChosenPatient] = useState<any | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Every opening starts from a clean form, so the last customer's name is never left behind.
  useEffect(() => {
    if (!open) return;
    setIdentityMode('new');
    setForm(BLANK);
    setClientSearch(''); setPatientSearch('');
    setClientMatches([]); setPatientMatches([]);
    setChosenClient(null); setChosenPatient(null);
    setSearchError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  // A swallowed search failure would read as "nobody of that name exists" and send the desk
  // into creating a second identity for a customer who already has one.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      if (identityMode === 'existing' && clientSearch.trim().length >= 2) {
        try {
          setClientMatches(unwrap(await searchCounterClients(clientSearch.trim())));
          setSearchError(null);
        } catch (err: any) {
          setClientMatches([]);
          setSearchError(describeApiError(err, 'The counter book could not be searched.'));
        }
      }
      if (identityMode === 'patient' && patientSearch.trim().length >= 2) {
        try {
          setPatientMatches(unwrap(await searchCounterPatients(patientSearch.trim())));
          setSearchError(null);
        } catch (err: any) {
          setPatientMatches([]);
          setSearchError(describeApiError(err, 'The patient register could not be searched.'));
        }
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [open, clientSearch, patientSearch, identityMode]);

  const submit = useCallback(async () => {
    const payload: any = { reason: form.reason.trim() || undefined };
    if (identityMode === 'new') {
      if (!form.name.trim()) { toastError('A name is required', 'Type the customer name before opening the ticket.'); return; }
      const age = form.ageYears.trim();
      if (age !== '' && (!Number.isSafeInteger(Number(age)) || Number(age) < 0 || Number(age) > 120)) {
        toastError('Check the age', 'Enter a whole age between 0 and 120, or leave it blank.');
        return;
      }
      payload.client = {
        name: form.name.trim(),
        ageYears: age === '' ? undefined : Number(age),
        phone: form.phone.trim() || undefined,
      };
    } else if (identityMode === 'existing') {
      if (!chosenClient) { toastError('Pick a customer', 'Search and select the returning customer.'); return; }
      payload.clientId = chosenClient.id;
    } else {
      if (!chosenPatient) { toastError('Pick a patient', 'Search and select the registered patient.'); return; }
      payload.patientId = chosenPatient.id;
    }

    setBusy(true);
    try {
      const response = await createCounterTicket(payload);
      const ticket = response?.data ?? response;
      success('Ticket open', `Now selling for ${identityOf(ticket).label}.`);
      onClose();
      navigate(`/dashboard/counter/${ticket.id}`);
    } catch (err: any) {
      toastError('Ticket not opened', describeApiError(err, 'The counter ticket could not be opened.'));
    } finally {
      setBusy(false);
    }
  }, [chosenClient, chosenPatient, form, identityMode, navigate, onClose, success, toastError]);

  if (!open) return null;

  const rowClass = (picked: boolean) => cn(
    'w-full px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-main)]',
    picked && 'bg-[var(--icon-cyan-bg)]',
  );
  const list = 'max-h-56 divide-y divide-[var(--border-color)] overflow-y-auto rounded-lg border border-[var(--border-color)]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { if (!busy) onClose(); }} />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-counter-title"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
        className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-xl"
      >
        <header className="flex items-center gap-3 border-b border-[var(--border-color)] px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)]"><Store className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <h2 id="new-counter-title" className="text-base font-semibold text-[var(--text-primary)]">New counter ticket</h2>
            <p className="text-xs text-[var(--text-secondary)]">Who is at the counter?</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-main)]"><X className="h-4 w-4" /></button>
        </header>

        <div className="space-y-3 overflow-y-auto p-5">
          <Segmented aria-label="Customer type" accent="cyan" value={identityMode} onChange={setIdentityMode} options={MODES} />

          {identityMode === 'new' && (
            <div className="space-y-3">
              <input autoFocus className={cn(INPUT, 'w-full')} placeholder="Name *" aria-label="Customer name"
                value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <input className={cn(INPUT, 'w-full')} type="number" min={0} max={120} placeholder="Age (optional)" aria-label="Age"
                  value={form.ageYears} onChange={(e) => setForm({ ...form, ageYears: e.target.value })} />
                <input className={cn(INPUT, 'w-full')} placeholder="Phone (optional)" aria-label="Phone"
                  value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
            </div>
          )}

          {identityMode === 'existing' && (
            <div className="space-y-2">
              <input autoFocus className={cn(INPUT, 'w-full')} placeholder="Search the counter book by name or phone" aria-label="Search the counter book"
                value={clientSearch} onChange={(e) => setClientSearch(e.target.value)} />
              <ul className={list}>
                {clientMatches.map((client) => (
                  <li key={client.id}>
                    <button type="button" className={rowClass(chosenClient?.id === client.id)} onClick={() => setChosenClient(client)}>
                      <span className="font-medium">{client.name}</span>
                      <span className="block text-xs text-[var(--text-secondary)]">
                        {client.ticketCount} visit(s) · {client.ageYears != null ? `${client.ageYears} yrs` : 'age not given'} · {client.phone || 'no phone'}
                        {client.registeredPatientId ? <span className="text-[var(--icon-orange-text)]"> · has a folder</span> : null}
                      </span>
                    </button>
                  </li>
                ))}
                {clientMatches.length === 0 && !searchError ? (
                  <li className="px-3 py-2 text-sm text-[var(--text-secondary)]">{clientSearch.trim().length >= 2 ? 'No counter customer matches.' : 'Type at least two letters to search.'}</li>
                ) : null}
              </ul>
            </div>
          )}

          {identityMode === 'patient' && (
            <div className="space-y-2">
              <input autoFocus className={cn(INPUT, 'w-full')} placeholder="Search the register by name, folder or phone" aria-label="Search the patient register"
                value={patientSearch} onChange={(e) => setPatientSearch(e.target.value)} />
              <ul className={list}>
                {patientMatches.map((patient) => (
                  <li key={patient.id}>
                    <button type="button" className={rowClass(chosenPatient?.id === patient.id)} onClick={() => setChosenPatient(patient)}>
                      <span className="flex items-center gap-3">
                        <PatientAvatar patient={patient} size="sm" />
                        <span>
                          {[patient.surname, patient.otherNames].filter(Boolean).join(' ')}
                          <span className="block text-xs text-[var(--text-secondary)]">Folder {patient.folderNumber}{patient.gender ? ` · ${patient.gender}` : ''}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
                {patientMatches.length === 0 && !searchError ? (
                  <li className="px-3 py-2 text-sm text-[var(--text-secondary)]">{patientSearch.trim().length >= 2 ? 'No registered patient matches.' : 'Type at least two letters to search.'}</li>
                ) : null}
              </ul>
            </div>
          )}

          {searchError ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)] px-3 py-2 text-sm text-[var(--icon-red-text)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {searchError} An empty list here may be this failure, not a missing name.
            </div>
          ) : null}

          <input className={cn(INPUT, 'w-full')} placeholder="What are they here for? (optional)" aria-label="Reason"
            value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          <p className="text-xs text-[var(--text-secondary)]">{HINTS[identityMode]} Clinical work belongs on the visit screen, not here.</p>
        </div>

        <footer className="flex justify-end gap-2 border-t border-[var(--border-color)] px-5 py-3">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" icon={UserPlus} loading={busy} disabled={busy}>Open ticket</Button>
        </footer>
      </form>
    </div>
  );
}

export default NewCounterTicketModal;
