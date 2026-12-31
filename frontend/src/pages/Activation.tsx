import { FormEvent, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import VeridianLogo from '../components/VeridianLogo';
import { useLicenseStore } from '../store/licenseStore';

/**
 * First screen of a new installation: the facility enters the licence key it was sold.
 * Nothing else in the app opens until this succeeds.
 */
export default function Activation() {
  const { status, activate } = useLicenseStore();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim()) { setError('Enter the licence key you received.'); return; }
    setBusy(true); setError('');
    try {
      await activate(key.trim());
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Activation failed. Check the key and try again.');
    } finally { setBusy(false); }
  };

  const problem = status && status.state !== 'unlicensed' ? status.message : '';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-main)] p-3 sm:p-4 lg:p-6">
      <div className="w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border-color)] rounded-2xl p-4 sm:p-6 lg:p-8 shadow-sm">
        <div className="flex justify-center mb-4"><VeridianLogo variant="full" size={120} /></div>
        <h1 className="text-xl font-bold text-[var(--text-primary)] text-center">Activate Veridian</h1>
        <p className="text-sm text-[var(--text-secondary)] text-center mt-1 mb-5">
          Enter the licence key supplied with your purchase. You only do this once on this computer.
        </p>
        {problem && (
          <div role="alert" className="mb-4 rounded-lg border border-[var(--icon-red-text)] bg-[var(--icon-red-bg)] px-3 py-2 text-sm text-[var(--icon-red-text)]">{problem}</div>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm font-semibold text-[var(--text-primary)]" htmlFor="license-key">Licence key</label>
          <textarea
            id="license-key" value={key} onChange={e => setKey(e.target.value)} rows={5} spellCheck={false} autoFocus
            placeholder="VRD1.…"
            className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--icon-cyan-text)]"
          />
          {error && <p role="alert" className="text-sm text-[var(--icon-red-text)]">{error}</p>}
          <button type="submit" disabled={busy}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--icon-cyan-text)] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60">
            <KeyRound className="w-4 h-4" /> {busy ? 'Checking…' : 'Activate'}
          </button>
        </form>
        <p className="mt-5 flex items-start gap-2 text-xs text-[var(--text-tertiary)]">
          <ShieldCheck className="w-4 h-4 flex-none" />
          The key is checked on this computer and works without internet. Lost your key? Contact your supplier.
        </p>
      </div>
    </div>
  );
}
