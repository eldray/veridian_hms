import { FormEvent, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Lock } from 'lucide-react';
import { useLicenseStore } from '../../store/licenseStore';
import { useToast } from '../../store/toastStore';
import { listWorkstations, releaseWorkstation, type LicenseModule, type Workstation } from '../../api/license';

const CARD = 'bg-[var(--bg-card)] rounded-xl border border-[var(--border-color)] p-4';

export default function LicenseTab() {
  const { status, activate, setDevModules, load, loadError, loaded } = useLicenseStore();
  const { success, error } = useToast();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [machines, setMachines] = useState<Workstation[]>([]);
  const refreshMachines = () => listWorkstations().then(setMachines).catch(() => setMachines([]));
  useEffect(() => { if (status?.mode === 'production') void refreshMachines(); }, [status?.mode, status?.licenseId]);

  if (!status) {
    if (!loaded) return <div className={CARD}>Loading licence…</div>;
    return (
      <div className={CARD}>
        <p className="text-sm text-[var(--text-primary)]">{loadError || 'The licence status could not be loaded.'}</p>
        <button type="button" onClick={() => { void load(); }} className="mt-3 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--border-color)]">Try again</button>
      </div>
    );
  }
  const catalogue = status.catalogue ?? [];
  const dev = status.mode === 'development';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    try { await activate(key.trim()); setKey(''); success('Licence updated', 'The new modules are available now.'); }
    catch (err: any) { error('Not accepted', err?.response?.data?.message || err?.message || 'Check the key and try again.'); }
    finally { setBusy(false); }
  };

  const toggleDev = async (id: LicenseModule) => {
    if (id === 'opd') return;
    const next = new Set(status.modules);
    next.has(id) ? next.delete(id) : next.add(id);
    try { await setDevModules([...next] as LicenseModule[]); }
    catch (err: any) { error('Could not switch', err?.message || 'Development switch failed.'); }
  };

  return (
    <div className="space-y-4">
      <div className={CARD}>
        <div className="flex items-center gap-2 mb-3">
          <KeyRound className="w-4 h-4 text-[var(--icon-cyan-text)]" />
          <h3 className="text-sm font-bold text-[var(--text-primary)]">Licence</h3>
        </div>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <div><dt className="text-[var(--text-tertiary)]">Licensed to</dt><dd className="font-medium">{status.facilityName ?? (dev ? 'Development copy (no key installed)' : '—')}</dd></div>
          <div><dt className="text-[var(--text-tertiary)]">Licence number</dt><dd className="font-medium">{status.licenseId ?? '—'}</dd></div>
          <div><dt className="text-[var(--text-tertiary)]">Computers included</dt><dd className="font-medium">{status.maxWorkstations ?? '—'}</dd></div>
          <div><dt className="text-[var(--text-tertiary)]">Support and updates until</dt><dd className="font-medium">{status.supportUntil ?? '—'}{status.supportState === 'expired' ? ' (ended)' : status.supportState === 'expiring' ? ` (${status.supportDaysLeft} days left)` : ''}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-[var(--text-secondary)]">{status.message}</p>
      </div>

      <div className={CARD}>
        <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3">Modules</h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {catalogue.map(({ id, label }) => {
            const on = status.modules.includes(id);
            return (
              <li key={id} className="flex items-center gap-2 text-sm">
                {dev && id !== 'opd' ? (
                  <input type="checkbox" checked={on} onChange={() => toggleDev(id)} aria-label={`Test ${label}`} />
                ) : on ? <CheckCircle2 className="w-4 h-4 text-[var(--icon-green-text)]" /> : <Lock className="w-4 h-4 text-[var(--text-tertiary)]" />}
                <span className={on ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}>{label}{!on && !dev ? ' — not included' : ''}</span>
              </li>
            );
          })}
        </ul>
        {dev && (
          <div className="mt-3 rounded-lg bg-[var(--bg-main)] p-3 text-xs text-[var(--text-secondary)]">
            Development test switch: tick or untick a module to test the app as a facility that bought only those modules.
            This switch does not exist in production builds.
            <button type="button" className="ml-2 underline" onClick={() => setDevModules(null).catch(() => undefined)}>Turn everything on</button>
          </div>
        )}
      </div>

      {!dev && (
        <div className={CARD}>
          <h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">Computers using this licence ({machines.length}{status.maxWorkstations ? ` of ${status.maxWorkstations}` : ''})</h3>
          <p className="text-xs text-[var(--text-secondary)] mb-2">A computer that is not used for 30 days frees its place automatically. Replaced a PC? Release the old one here.</p>
          {machines.length === 0 ? <p className="text-xs text-[var(--text-tertiary)]">None recorded yet.</p> : (
            <ul className="divide-y divide-[var(--border-color)] text-sm">
              {machines.map(m => (
                <li key={m.id} className="flex items-center justify-between py-1.5">
                  <span>{m.name || m.id.slice(0, 8)} <span className="text-xs text-[var(--text-tertiary)]">last used {new Date(m.lastSeen).toLocaleDateString()}</span></span>
                  <button type="button" className="text-xs underline" onClick={async () => { await releaseWorkstation(m.id).catch(() => undefined); void refreshMachines(); }}>Release</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!dev && (
        <form onSubmit={submit} className={CARD}>
          <h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">Add a module or renew</h3>
          <p className="text-xs text-[var(--text-secondary)] mb-2">Bought another module? Paste the new key from your supplier. It replaces the current one.</p>
          <textarea value={key} onChange={e => setKey(e.target.value)} rows={3} spellCheck={false} placeholder="VRD1.…"
            className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-2 font-mono text-xs" />
          <button type="submit" disabled={busy || !key.trim()} className="mt-2 rounded-lg bg-[var(--icon-cyan-text)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? 'Checking…' : 'Update licence'}
          </button>
        </form>
      )}
    </div>
  );
}
