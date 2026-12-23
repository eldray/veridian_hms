import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ClipboardList, Lock, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import api from '../../api/api';
import { confirmDialog } from '../../context/ConfirmDialog';

type RecordRow = {
  id: string; testedAt: string; entryPoint: string; testingStatus: string; result: string;
  resultConfirmed: boolean; counsellingPreTest: boolean; counsellingPostTest: boolean;
  previouslyKnownPositive: boolean; newlyIdentifiedPositive: boolean; linkageStatus: string;
  attendanceStatus?: string | null; editable?: boolean; [key: string]: any;
};

const inputClass = 'w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:ring-2 focus:ring-[var(--icon-cyan-text)] focus:border-[var(--icon-cyan-text)]';
const labelClass = 'mb-1 block text-xs font-medium text-[var(--text-secondary)]';
const formatOption = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, character => character.toUpperCase());

export default function HIVTestingPanel({ patientId, attendanceId }: { patientId: string; attendanceId?: string }) {
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<any>({
    entryPoint: 'OPD', testingApproach: 'provider_initiated',
    consentGiven: false, testingConsentGiven: false, counsellingPreTest: false, counsellingPostTest: false,
    testingStatus: 'not_started', result: 'pending', resultConfirmed: false,
    firstTimeTester: null, previousTesting: 'unknown', previouslyKnownPositive: false,
    newlyIdentifiedPositive: false, indexTesting: false, stiRelated: false,
    keyPopulationCategory: '', linkageStatus: 'not_assessed',
    testAlgorithm: '', testKit: '', referralFacility: '', referralOutcome: '', notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/hiv-testing/patient/' + patientId);
      setRecords(response.data?.data || response.data?.records || []);
    } catch {
      setMessage('Could not load HTS history. Check your access and try again.');
    } finally { setLoading(false); }
  }, [patientId]);

  useEffect(() => { void load(); }, [load]);

  const update = (key: string, value: any) => setForm((old: any) => ({ ...old, [key]: value }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.consentGiven) { setMessage('Document consent for HTS counselling before saving.'); return; }
    if (['testing', 'completed'].includes(form.testingStatus) && !form.testingConsentGiven) { setMessage('Separate consent for HIV testing is required before testing begins.'); return; }
    if (form.testingStatus === 'completed' && form.result === 'pending') { setMessage('A completed test must have a recorded result.'); return; }
    if (form.testingStatus === 'declined' && form.result !== 'pending') { setMessage('A declined test cannot have a test result.'); return; }
    setSaving(true); setMessage('');
    try {
      const payload = { ...form, firstTimeTester: form.firstTimeTester === 'yes' ? true : form.firstTimeTester === 'no' ? false : null };
      if (editingId) await api.put('/hiv-testing/' + editingId, payload);
      else await api.post('/hiv-testing', { ...payload, patientId, attendanceId });
      setMessage(editingId ? 'HTS record updated.' : 'HTS record saved.');
      setShowForm(false);
      setEditingId(null);
      setForm((old: any) => ({ ...old, consentGiven: false, testingConsentGiven: false, result: 'pending', resultConfirmed: false, testingStatus: 'not_started', counsellingPreTest: false, counsellingPostTest: false, notes: '' }));
      await load();
    } catch (error: any) {
      setMessage(error.response?.data?.message || error.message || 'Could not save HTS record.');
    } finally { setSaving(false); }
  };

  const startEdit = (row: RecordRow) => {
    setForm({
      ...row,
      firstTimeTester: row.firstTimeTester === true ? 'yes' : row.firstTimeTester === false ? 'no' : 'unknown',
      previousTesting: row.previousTesting || 'unknown',
      testingApproach: row.testingApproach || 'provider_initiated',
      testAlgorithm: row.testAlgorithm || '', testKit: row.testKit || '',
      keyPopulationCategory: row.keyPopulationCategory || '',
      referralFacility: row.referralFacility || '', referralOutcome: row.referralOutcome || '', notes: row.notes || '',
    });
    setEditingId(row.id);
    setShowForm(true);
    setMessage('');
  };
  const remove = async (row: RecordRow) => {
    if (!(await confirmDialog({ title: 'Delete HTS record', message: 'Delete this HIV counselling / testing record? This cannot be undone.', confirmText: 'Delete' }))) return;
    try {
      await api.delete('/hiv-testing/' + row.id);
      setMessage('HTS record deleted.');
      await load();
    } catch (error: any) {
      setMessage(error.response?.data?.message || error.message || 'Could not delete HTS record.');
    }
  };
  const rowActions = (row: RecordRow) => row.editable ? (
    <span className="inline-flex gap-1">
      <button type="button" onClick={() => startEdit(row)} className="rounded-md border border-[var(--border-color)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-main)]"><Pencil className="inline h-3.5 w-3.5 mr-1" />Edit</button>
      <button type="button" onClick={() => void remove(row)} className="rounded-md border border-[var(--border-color)] px-2 py-1 text-xs text-red-600 hover:bg-[var(--bg-main)]"><Trash2 className="inline h-3.5 w-3.5 mr-1" />Delete</button>
    </span>
  ) : (
    <span title="Locked: the attendance is completed or closed" className="inline-flex items-center gap-1 text-xs text-[var(--text-tertiary)]"><Lock className="h-3.5 w-3.5" /> Locked</span>
  );

  const field = (title: string, key: string, options: string[]) => (
    <label className="block"><span className={labelClass}>{title}</span>
      <select className={inputClass} value={form[key] ?? ''} onChange={e => {
        const value = e.target.value;
        update(key, value);
        if (key === 'testingStatus') {
          if (value !== 'completed') {
            update('result', 'pending');
            update('resultConfirmed', false);
            update('previouslyKnownPositive', false);
            update('newlyIdentifiedPositive', false);
          }
          if (!['testing', 'completed'].includes(value)) update('testingConsentGiven', false);
        }
        if (key === 'result' && value !== 'positive') {
          update('previouslyKnownPositive', false);
          update('newlyIdentifiedPositive', false);
          update('resultConfirmed', false);
        }
      }}>
        {options.map(option => <option key={option} value={option}>{formatOption(option)}</option>)}
      </select>
    </label>
  );
  const check = (title: string, key: string) => (
    <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
      <input type="checkbox" checked={!!form[key]} onChange={e => {
        const checked = e.target.checked;
        update(key, checked);
        if (key === 'previouslyKnownPositive' && checked) update('newlyIdentifiedPositive', false);
        if (key === 'newlyIdentifiedPositive' && checked) update('previouslyKnownPositive', false);
      }} className="h-4 w-4 rounded border-[var(--border-color)] accent-[var(--icon-cyan-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)]" /> {title}
    </label>
  );

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold text-[var(--text-primary)] flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> HIV Counselling &amp; Testing (HTS)</h2>
        <p className="text-xs text-[var(--text-secondary)] mt-1">This is where you record each HIV counselling episode, whether or not the client proceeds to testing. Records are confidential and retained separately.</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => void load()} className="rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-main)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)]"><RefreshCw className="inline h-4 w-4 mr-1" /> Refresh</button>
        <button type="button" aria-expanded={showForm} onClick={() => { if (showForm) { setShowForm(false); setEditingId(null); } else { setEditingId(null); setShowForm(true); } }} className="rounded-lg bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] px-3 py-2 text-sm font-medium hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)]"><Plus className="inline h-4 w-4 mr-1" /> Record counselling / test</button>
      </div>
    </div>
    {message && <div role="status" className="rounded-lg border border-[var(--border-color)] p-3 text-sm text-[var(--text-secondary)]">{message}</div>}
    <div className="rounded-lg border border-[var(--icon-cyan-text)] bg-[var(--icon-cyan-bg)] p-3 text-xs text-[var(--icon-cyan-text)]">
      <strong>Where to enter counselling:</strong> Select <strong>Record counselling / test</strong>, document HTS counselling consent, then choose <strong>Counselling</strong> as the episode status and tick pre-test and/or post-test counselling as applicable. Separate HIV testing consent is required only when testing is to begin.
    </div>
    {showForm && <form onSubmit={save} className="rounded-xl border border-[var(--border-color)] p-4 space-y-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]"><ClipboardList className="h-4 w-4" /> {editingId ? 'Edit HTS record' : 'HTS counselling episode / testing record'}</div>
      <p className="text-xs text-[var(--text-secondary)]">Start with the episode status. The form will show only the fields needed for counselling or testing. A test result is recorded only after testing is completed.</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {field('Entry point', 'entryPoint', ['OPD','IPD','ANC','CWC','Family Planning','Maternity','Outreach','Other'])}
        {field('Testing approach', 'testingApproach', ['provider_initiated','client_initiated','index_testing','other'])}
        {field('Episode status', 'testingStatus', ['not_started','counselling','testing','completed','declined'])}
      </div>

      <section className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 space-y-3">
        <div>
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">Counselling consent and activities</h3>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">Record the client's consent for counselling and the counselling actually provided.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {check('Consent for HTS counselling documented', 'consentGiven')}
          {check('Pre-test counselling completed', 'counsellingPreTest')}
          {check('Post-test counselling completed', 'counsellingPostTest')}
        </div>
      </section>

      {['testing','completed'].includes(form.testingStatus) && (
        <section className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 space-y-3">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">HIV testing details</h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">Testing consent is separate from counselling consent. Complete these fields only when a test is being performed.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {check('Separate consent for HIV testing', 'testingConsentGiven')}
            {form.testingStatus === 'completed' && field('Final test result', 'result', ['pending','positive','negative','invalid','inconclusive'])}
            {field('Previous testing history', 'previousTesting', ['unknown','never_tested','tested_before','known_positive'])}
            {field('First-time tester', 'firstTimeTester', ['unknown','yes','no'])}
            <label className="block"><span className={labelClass}>Test algorithm / sequence</span><input className={inputClass} value={form.testAlgorithm} onChange={e => update('testAlgorithm',e.target.value)} /></label>
            <label className="block"><span className={labelClass}>Test kit(s)</span><input className={inputClass} value={form.testKit} onChange={e => update('testKit',e.target.value)} /></label>
          </div>
          {form.testingStatus === 'completed' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 border-t border-[var(--border-color)] pt-3">
              {check('Final result confirmed', 'resultConfirmed')}
              {form.result === 'positive' && check('Previously known positive', 'previouslyKnownPositive')}
              {form.result === 'positive' && !form.previouslyKnownPositive && check('Newly identified positive', 'newlyIdentifiedPositive')}
              {check('Index testing', 'indexTesting')}
              {check('STI-related testing', 'stiRelated')}
            </div>
          )}
        </section>
      )}

      {(form.testingStatus === 'completed' && form.result === 'positive' && form.resultConfirmed) && (
        <section className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 space-y-3">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">Referral and linkage to care</h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">Record the referral destination and outcome for a confirmed positive result.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {field('Linkage outcome', 'linkageStatus', ['not_assessed','not_applicable','referred','linked','declined','unable_to_contact'])}
            <label className="block"><span className={labelClass}>Referral facility</span><input className={inputClass} value={form.referralFacility} onChange={e => update('referralFacility',e.target.value)} /></label>
            <label className="block"><span className={labelClass}>Referral outcome</span><input className={inputClass} value={form.referralOutcome} onChange={e => update('referralOutcome',e.target.value)} /></label>
            <label className="block"><span className={labelClass}>Key population category (optional)</span><input className={inputClass} value={form.keyPopulationCategory} onChange={e => update('keyPopulationCategory',e.target.value)} /></label>
          </div>
        </section>
      )}

      {form.testingStatus !== 'completed' && (
        <p className="rounded-lg border border-[var(--border-color)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {form.testingStatus === 'counselling'
            ? 'Counselling-only episode: no test result or testing consent is required.'
            : form.testingStatus === 'testing'
              ? 'Testing is in progress. Record the result after the test is completed.'
              : form.testingStatus === 'declined'
                ? 'The client declined testing. No test result should be recorded.'
                : 'Choose Counselling to record a counselling-only episode, or Testing when the client has consented to proceed.'}
        </p>
      )}
      <label className="block"><span className={labelClass}>Counselling / follow-up notes (avoid unnecessary identifying details)</span><textarea className={inputClass} rows={3} value={form.notes} onChange={e => update('notes',e.target.value)} /></label>
      <div className="flex justify-end gap-2"><button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-[var(--border-color)] px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-main)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)]">Cancel</button><button disabled={saving} className="rounded-lg bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] px-4 py-2 text-sm font-semibold hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--icon-cyan-text)] disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Update HTS record' : 'Save HTS record'}</button></div>
    </form>}
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">HTS history</h3>
      <span className="rounded-full bg-[var(--bg-main)] px-2.5 py-1 text-xs text-[var(--text-secondary)]">{records.length} {records.length === 1 ? 'record' : 'records'}</span>
    </div>
    <div className="space-y-2 md:hidden">
      {loading ? <div className="rounded-lg border border-[var(--border-color)] p-4 text-center text-sm text-[var(--text-secondary)]">Loading confidential history…</div>
      : records.length === 0 ? <div className="rounded-lg border border-[var(--border-color)] p-4 text-center text-sm text-[var(--text-secondary)]">No HTS records for this patient.</div>
      : records.map(row => <article key={row.id} className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-sm font-medium text-[var(--text-primary)]">{new Date(row.testedAt).toLocaleDateString('en-GB')}</p><p className="text-xs text-[var(--text-secondary)]">{row.entryPoint}</p></div>
          <span className="rounded-full bg-[var(--bg-main)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)]">{formatOption(row.testingStatus)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-color)] pt-2 text-xs">
          <div><p className="text-[var(--text-tertiary)]">Result</p><p className="mt-0.5 text-[var(--text-primary)]">{formatOption(row.result)}{row.result === 'positive' && !row.resultConfirmed ? ' (unconfirmed)' : ''}</p></div>
          <div><p className="text-[var(--text-tertiary)]">Counselling</p><p className="mt-0.5 text-[var(--text-primary)]">{row.counsellingPreTest ? 'Pre-test' : ''}{row.counsellingPreTest && row.counsellingPostTest ? ' + ' : ''}{row.counsellingPostTest ? 'Post-test' : !row.counsellingPreTest ? '—' : ''}</p></div>
          <div><p className="text-[var(--text-tertiary)]">Previously known positive</p><p className="mt-0.5 text-[var(--text-primary)]">{row.previouslyKnownPositive ? 'Yes' : 'No'}</p></div>
          <div><p className="text-[var(--text-tertiary)]">Newly identified positive</p><p className="mt-0.5 text-[var(--text-primary)]">{row.newlyIdentifiedPositive ? 'Yes' : 'No'}</p></div>
        </div>
        <p className="text-xs text-[var(--text-secondary)]">Linkage: {formatOption(row.linkageStatus)}</p>
        <div className="border-t border-[var(--border-color)] pt-2">{rowActions(row)}</div>
      </article>)}
    </div>
    <div className="hidden overflow-x-auto rounded-xl border border-[var(--border-color)] md:block">
      <table className="min-w-[860px] w-full text-sm text-[var(--text-primary)]"><thead className="bg-[var(--bg-main)] text-[var(--text-secondary)]"><tr>{['Date','Entry point','Status','Result','Counselling','Previous positive','New positive','Linkage','Actions'].map(h => <th key={h} className="px-3 py-2 text-left text-xs font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-[var(--border-color)]">
        {loading ? <tr><td colSpan={9} className="p-5 text-center text-[var(--text-secondary)]">Loading confidential history…</td></tr>
        : records.length === 0 ? <tr><td colSpan={9} className="p-5 text-center text-[var(--text-secondary)]">No HTS records for this patient.</td></tr>
        : records.map(row => <tr key={row.id} className="transition-colors hover:bg-[var(--bg-main)]"><td className="px-3 py-2 whitespace-nowrap text-[var(--text-secondary)]">{new Date(row.testedAt).toLocaleDateString('en-GB')}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{row.entryPoint}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{formatOption(row.testingStatus)}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{formatOption(row.result)}{row.result === 'positive' && !row.resultConfirmed ? ' (unconfirmed)' : ''}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{row.counsellingPreTest ? 'Pre' : ''}{row.counsellingPreTest && row.counsellingPostTest ? ' + ' : ''}{row.counsellingPostTest ? 'Post' : '—'}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{row.previouslyKnownPositive ? 'Yes' : 'No'}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{row.newlyIdentifiedPositive ? 'Yes' : 'No'}</td><td className="px-3 py-2 text-[var(--text-secondary)]">{formatOption(row.linkageStatus)}</td><td className="px-3 py-2 whitespace-nowrap">{rowActions(row)}</td></tr>)}
      </tbody></table>
    </div>
    <p className="flex items-start gap-2 text-xs text-[var(--text-tertiary)]"><AlertCircle className="h-4 w-4 shrink-0" /> Records can be edited or deleted only while their attendance is open; once it is completed they are locked. A reactive screening result is not automatically a confirmed HIV diagnosis. Follow the approved national testing algorithm and record linkage only when confirmed.</p>
  </div>;
}
