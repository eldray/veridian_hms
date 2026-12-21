import { useEffect, useState } from 'react';
import { AlertTriangle, Archive, CheckCircle2, Database, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import api from '../api/api';
import { PageHeader } from '../components/ui';

type SourceForm = {
  facilityName: string;
  facilitySlug: string;
  server: string;
  database: string;
  port: string;
  schema: string;
  username: string;
  password: string;
};

type Preview = {
  sourceServer: string;
  sourceDatabase: string;
  tables: Array<{ schemaName: string; tableName: string; rowCount: string }>;
  tableCount: number;
  estimatedRows: string;
  estimateOnly: boolean;
};

type RunStatus = {
  runKey: string;
  sourceServer: string;
  sourceDatabase: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  totalTables: number;
  completedTables: number;
  failedTables: number;
  archivedRows: string;
  errorMessage?: string | null;
};

const initialForm: SourceForm = {
  facilityName: 'Fuo Community Hospital',
  facilitySlug: 'fuo',
  server: '',
  database: 'HospitalBooks',
  port: '1433',
  schema: 'dbo',
  username: '',
  password: '',
};

const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export default function LegacyMigrationCentre() {
  const [form, setForm] = useState<SourceForm>(initialForm);
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [run, setRun] = useState<RunStatus | null>(null);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [busy, setBusy] = useState<'test' | 'preview' | 'archive' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Keep the current Fuo archive run key as the default so the existing
  // incomplete archive can be resumed instead of creating a duplicate run.
  const [runKey, setRunKey] = useState('hospitalbooks-recopy-2026-12-19');

  useEffect(() => {
    let cancelled = false;
    api.get('/legacy-migration/config').then(response => {
      if (cancelled) return;
      const data = response.data?.data || {};
      setForm(current => ({ ...current, facilityName: data.facilityName || current.facilityName, facilitySlug: data.facilitySlug || current.facilitySlug, server: data.server || '', database: data.database || current.database, port: data.port || current.port, schema: data.schema ?? current.schema, username: data.username || '', password: '' }));
      setPasswordConfigured(Boolean(data.passwordConfigured));
      const database = String(data.database || 'HospitalBooks');
      api.get('/legacy-migration/runs/latest', { params: { database } }).then(runResponse => {
        if (!cancelled) {
          const latestRun = runResponse.data?.data as RunStatus | undefined;
          if (latestRun) {
            setRun(latestRun);
            setRunKey(latestRun.runKey);
          }
        }
      }).catch(runError => {
        if (!cancelled && runError?.response?.status !== 404) {
          setError(runError?.response?.data?.message || 'Could not restore the latest archive progress.');
        }
      });
    }).catch(e => { if (!cancelled) setError(e?.response?.data?.message || 'Could not load saved source connection.'); });
    return () => { cancelled = true; };
  }, []);

  const payload = () => ({
    facilityName: form.facilityName,
    facilitySlug: slugify(form.facilitySlug || form.facilityName),
    server: form.server.trim(),
    database: form.database.trim(),
    port: Number(form.port || 1433),
    schema: form.schema.trim() || undefined,
    username: form.username.trim(),
    password: form.password,
  });

  const update = (key: keyof SourceForm, value: string) => {
    setForm(current => ({ ...current, [key]: value }));
    setPreview(null);
    setBackupConfirmed(false);
  };

  const saveConfig = async () => {
    setSavingConfig(true); setError(''); setMessage('');
    try {
      const response = await api.put('/legacy-migration/config', payload());
      setPasswordConfigured(Boolean(response.data?.data?.passwordConfigured));
      setForm(current => ({ ...current, password: '' }));
      setMessage(response.data?.message || 'Source connection saved securely.');
    } catch (e: any) { setError(e?.response?.data?.message || e.message || 'Could not save source connection.'); }
    finally { setSavingConfig(false); }
  };

  const testConnection = async () => {
    setBusy('test'); setError(''); setMessage('');
    try {
      const response = await api.post('/legacy-migration/test-connection', payload());
      setMessage(`Connected successfully to ${response.data.data.serverName} / ${response.data.data.databaseName}.`);
    } catch (e: any) {
      setError(e?.response?.data?.message || e.message || 'Connection test failed.');
    } finally { setBusy(null); }
  };

  const previewSource = async () => {
    setBusy('preview'); setError(''); setMessage(''); setPreview(null);
    try {
      const response = await api.post('/legacy-migration/preview', payload());
      setPreview(response.data.data);
      setMessage(response.data.message || 'Read-only preview completed.');
    } catch (e: any) {
      setError(e?.response?.data?.message || e.message || 'Source preview failed.');
    } finally { setBusy(null); }
  };

  const startArchive = async () => {
    if (!preview || !backupConfirmed) return;
    setBusy('archive'); setError(''); setMessage('');
    try {
      const response = await api.post('/legacy-migration/archive', {
        ...payload(), runKey, confirmArchive: true,
      });
      setMessage(response.data.message || 'Archive started.');
      setRun({
        runKey, sourceServer: form.server, sourceDatabase: form.database, status: 'starting',
        startedAt: new Date().toISOString(), totalTables: preview.tableCount,
        completedTables: 0, failedTables: 0, archivedRows: '0',
      });
    } catch (e: any) {
      setError(e?.response?.data?.message || e.message || 'Could not start archive.');
    } finally { setBusy(null); }
  };

  useEffect(() => {
    if (!run || ['completed', 'failed'].includes(run.status)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await api.get(`/legacy-migration/runs/${encodeURIComponent(run.runKey)}`, {
          params: { database: run.sourceDatabase },
        });
        if (!cancelled) setRun(response.data.data);
      } catch (e: any) {
        if (!cancelled && e?.response?.status !== 404) {
          setError(e?.response?.data?.message || 'Unable to read archive progress.');
        }
      }
    };
    const timer = window.setInterval(poll, 5000);
    poll();
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [run?.runKey, run?.sourceDatabase, run?.status]);

  return (
    <div className="space-y-4 p-3 sm:p-4">
      <PageHeader title="Legacy Migration Centre" subtitle="Connect to a HospitalBooks source, inspect it, and archive its historical records." icon={Database} accent="cyan" backTo="/dashboard" />

      <div className="rounded-xl border p-3 sm:p-4" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
        <div className="flex items-center gap-2 mb-3">
          <Server className="w-4 h-4" style={{ color: 'var(--icon-cyan-text)' }} />
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Source facility connection</h2>
        </div>
        <p className="text-xs mb-4" style={{ color: 'var(--text-secondary)' }}>Saved source details are loaded automatically. Save changes once; the SQL password is encrypted on the server and is never sent back to the browser.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {([
            ['facilityName', 'Facility name', 'Fuo Community Hospital'],
            ['facilitySlug', 'Facility code', 'fuo'],
            ['server', 'SQL Server address / IP', 'FCHLIVESVR'],
            ['database', 'Database name', 'HospitalBooks'],
            ['port', 'SQL Server port', '1433'],
            ['schema', 'Schema (optional)', 'dbo'],
            ['username', 'SQL username', 'Read-only SQL login'],
          ] as Array<[keyof SourceForm, string, string]>).map(([key, label, placeholder]) => (
            <label key={key} className="block">
              <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>{label}</span>
              <input value={form[key]} onChange={e => update(key, e.target.value)} placeholder={placeholder}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ background: 'var(--bg-main)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }} />
            </label>
          ))}
          <label className="block">
            <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>SQL password</span>
            <input type="password" autoComplete="new-password" value={form.password} onChange={e => update('password', e.target.value)} placeholder={passwordConfigured ? 'Saved securely — enter a new password to replace' : 'Enter source password'}
              className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--bg-main)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          <button type="button" onClick={saveConfig} disabled={savingConfig || !!busy} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" style={{ background: 'var(--icon-green-text)' }}>{savingConfig ? 'Saving…' : 'Save connection details'}</button>
          <button type="button" onClick={testConnection} disabled={!!busy} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
            <RefreshCw className="w-3.5 h-3.5" /> {busy === 'test' ? 'Testing…' : 'Test connection'}
          </button>
          <button type="button" onClick={previewSource} disabled={!!busy} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" style={{ background: 'var(--icon-cyan-text)' }}>
            <Database className="w-3.5 h-3.5" /> {busy === 'preview' ? 'Inspecting…' : 'Preview source'}
          </button>
        </div>
        {message && <p role="status" className="mt-3 text-xs" style={{ color: 'var(--icon-green-text, var(--text-primary))' }}>{message}</p>}
        {error && <p role="alert" className="mt-3 text-xs" style={{ color: 'var(--icon-red-text)' }}>{error}</p>}
      </div>

      {preview && (
        <div className="rounded-xl border p-3 sm:p-4 space-y-3" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--icon-green-text)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Source preview</h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="rounded-lg p-3" style={{ background: 'var(--bg-main)' }}><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Tables</p><p className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{preview.tableCount}</p></div>
            <div className="rounded-lg p-3" style={{ background: 'var(--bg-main)' }}><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Estimated rows</p><p className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{Number(preview.estimatedRows).toLocaleString()}</p></div>
            <div className="rounded-lg p-3 col-span-2 sm:col-span-1" style={{ background: 'var(--bg-main)' }}><p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Source</p><p className="text-sm font-semibold break-all" style={{ color: 'var(--text-primary)' }}>{preview.sourceServer}/{preview.sourceDatabase}</p></div>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>These are SQL Server metadata estimates. Preview does not copy records.</p>
          <div className="overflow-auto max-h-72 rounded-lg border" style={{ borderColor: 'var(--border-color)' }}>
            <table className="w-full text-xs">
              <thead className="sticky top-0" style={{ background: 'var(--bg-main)', color: 'var(--text-secondary)' }}><tr><th className="text-left p-2">Schema</th><th className="text-left p-2">Table</th><th className="text-right p-2">Estimated rows</th></tr></thead>
              <tbody>{preview.tables.map(row => <tr key={row.schemaName + '.' + row.tableName} className="border-t" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}><td className="p-2">{row.schemaName}</td><td className="p-2">{row.tableName}</td><td className="p-2 text-right tabular-nums">{Number(row.rowCount).toLocaleString()}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border-color)' }}>
            <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4" style={{ color: 'var(--icon-orange-text)' }} /><p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Archive approval</p></div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Archiving copies raw historical tables into Veridian's legacy archive. It does not create live patients, attendances, clinical records, bills or stock transactions.</p>
            <label className="flex items-start gap-2 text-xs" style={{ color: 'var(--text-primary)' }}>
              <input type="checkbox" checked={backupConfirmed} onChange={e => setBackupConfirmed(e.target.checked)} className="mt-0.5" />
              I have backed up the destination Veridian database and verified the backup.
            </label>
            <label className="block">
              <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>Archive run key (use the existing key to resume)</span>
              <input value={runKey} onChange={e => setRunKey(e.target.value.trim().toLowerCase())}
                className="w-full rounded-lg border px-3 py-2 text-xs font-mono outline-none"
                style={{ background: 'var(--bg-main)', color: 'var(--text-primary)', borderColor: 'var(--border-color)' }} />
            </label>
            <button type="button" onClick={startArchive} disabled={!backupConfirmed || !!busy || !runKey} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-40" style={{ background: 'var(--icon-cyan-text)' }}>
              <Archive className="w-3.5 h-3.5" /> {busy === 'archive' ? 'Starting…' : 'Start raw archive'}
            </button>
          </div>
        </div>
      )}

      {run && (
        <div className="rounded-xl border p-3 sm:p-4 space-y-2" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Archive progress</h2>
          <div className="flex items-center justify-between text-xs"><span style={{ color: 'var(--text-secondary)' }}>Status: {run.status}</span><span style={{ color: 'var(--text-secondary)' }}>{run.completedTables}/{run.totalTables} tables</span></div>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-main)' }}><div className="h-full rounded-full" style={{ width: `${run.totalTables ? run.completedTables / run.totalTables * 100 : 0}%`, background: 'var(--icon-cyan-text)' }} /></div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Archived rows: {Number(run.archivedRows).toLocaleString()} · Failed tables: {run.failedTables}</p>
          {run.status === 'completed' && <p className="text-xs" style={{ color: 'var(--icon-green-text)' }}>Raw archive completed. Operational migration is a separate, not-yet-available workflow.</p>}
          {run.status === 'failed' && <p className="text-xs" style={{ color: 'var(--icon-red-text)' }}>Archive failed or has incomplete tables. {run.errorMessage || 'Review the archive records before retrying.'}</p>}
        </div>
      )}

      <div className="rounded-xl border p-3 text-xs flex gap-2" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
        <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--icon-orange-text)' }} />
        This first release provides source connection, read-only preview, and raw archiving. It deliberately does not offer an operational import button until facility-specific identity, clinical, pharmacy and financial mapping and reconciliation workflows are implemented and approved.
      </div>
    </div>
  );
}
