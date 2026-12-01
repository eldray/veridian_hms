// src/components/settings/NHISConfigTab.tsx - PROFESSIONAL REDESIGN
// Logic untouched: every field, load/save/test/reset, validation and endpoint
// is exactly as before. Only layout changed:
//  - Removed the standalone "NHIS Configuration" header card — Settings already
//    has a tab label, and the extra card pushed everything down.
//  - Sections are bg-card (not bg-main) with p-4, same as every other page.
//  - Denser: space-y-4, gap-4, p-4, text-md -> text-sm headings.
//  - No code removed.
//  - DENSITY PASS 2 (2026-11-15): still towered — space-y-4 -> space-y-3, section
//    p-4 -> p-3, grids gap-4 -> gap-3, headings mb-4 -> mb-3, footer pt-4 -> pt-3,
//    buttons px-4 py-2 -> px-3 py-1.5, loading p-8 -> p-6.
//  - TOKENS: hard-coded green/red/gray colours (toggle + banners) replaced with
//    var(--icon-*) tokens, like every other tab. No logic touched.
import { useState, useEffect } from 'react';
import { useToast } from '../../store/toastStore';
import { Save, Shield, Building, FileText, Globe, Key, CheckCircle, Loader, AlertCircle, X, TestTube } from 'lucide-react';
import api from '../../api/api';

interface NHISConfigData {
  nhisFacilityCode: string;
  nhisFacilityType: string;
  nhisAccreditationNumber: string;
  nhisAccreditationDate?: string;
  nhisAccreditationExpiry?: string;
  nhisContactPerson?: string;
  nhisContactPhone?: string;
  nhisContactEmail?: string;
  nhisApiBaseUrl?: string;
  nhisApiClientId?: string;
  nhisApiClientSecret?: string;
  nhisApiTokenEndpoint?: string;
  nhisApiEligibilityEndpoint?: string;
  nhisApiCccEndpoint?: string;
  nhisApiActive: boolean;
}

export default function NHISConfigTab() {
  const { success, error: toastError } = useToast();
  const [formData, setFormData] = useState<NHISConfigData>({ nhisFacilityCode: '', nhisFacilityType: 'Primary', nhisAccreditationNumber: '', nhisApiBaseUrl: '', nhisApiClientId: '', nhisApiClientSecret: '', nhisApiTokenEndpoint: '', nhisApiEligibilityEndpoint: '', nhisApiCccEndpoint: '', nhisApiActive: false });
  const [hasChanges, setHasChanges] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const facilityTypes = ['CHPS', 'Tertiary', 'Secondary', 'Primary', 'Clinic', 'Health_Center', 'Maternity_Home'];

  const [claimItForm, setClaimItForm] = useState({ baseUrl: '', username: '', password: '', format: 'json' as 'json' | 'xml', enabled: false });
  const [claimItPasswordConfigured, setClaimItPasswordConfigured] = useState(false);
  const [claimItSaving, setClaimItSaving] = useState(false);
  const [claimItTesting, setClaimItTesting] = useState(false);
  const [claimItResult, setClaimItResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadClaimItConfig = async () => {
    try {
      const response = await api.get('/insurance-claims/claimit/config');
      const data = response.data?.data || response.data;
      setClaimItForm({ baseUrl: data.baseUrl || '', username: data.username || '', password: '', format: data.format === 'xml' ? 'xml' : 'json', enabled: Boolean(data.enabled) });
      setClaimItPasswordConfigured(Boolean(data.passwordConfigured));
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to load CLAIM-it configuration');
    }
  };

  const saveClaimItConfig = async () => {
    setClaimItSaving(true);
    setError(null);
    try {
      const response = await api.put('/insurance-claims/claimit/config', {
        baseUrl: claimItForm.baseUrl,
        username: claimItForm.username,
        password: claimItForm.password || undefined,
        format: claimItForm.format,
        enabled: claimItForm.enabled,
      });
      const data = response.data?.data || response.data;
      setClaimItForm({ baseUrl: data.baseUrl || '', username: data.username || '', password: '', format: data.format === 'xml' ? 'xml' : 'json', enabled: Boolean(data.enabled) });
      setClaimItPasswordConfigured(Boolean(data.passwordConfigured));
      success('CLAIM-it Settings Saved', 'The connection details have been stored securely.');
    } catch (err: any) {
      const message = err.response?.data?.message || 'Failed to save CLAIM-it settings';
      setError(message);
      toastError('CLAIM-it Save Failed', message);
    } finally { setClaimItSaving(false); }
  };

  const testClaimItConnection = async () => {
    setClaimItTesting(true);
    setClaimItResult(null);
    try {
      const response = await api.post('/insurance-claims/claimit/test-connection');
      const data = response.data?.data || response.data;
      setClaimItResult({ ok: Boolean(data.ok), message: data.message || (data.ok ? 'Connection successful.' : 'Connection failed.') });
    } catch (err: any) {
      setClaimItResult({ ok: false, message: err.response?.data?.message || 'Could not test CLAIM-it connection.' });
    } finally { setClaimItTesting(false); }
  };

  const loadNHISConfig = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const apiStatusResponse = await api.get('/settings/nhis/status');
      const apiStatus = apiStatusResponse.data?.data || apiStatusResponse.data || apiStatusResponse;
      setFormData({ nhisFacilityCode: apiStatus.nhisFacilityCode || '', nhisFacilityType: apiStatus.nhisFacilityType || 'Primary', nhisAccreditationNumber: apiStatus.nhisAccreditationNumber || '', nhisAccreditationDate: apiStatus.nhisAccreditationDate, nhisAccreditationExpiry: apiStatus.nhisAccreditationExpiry, nhisContactPerson: apiStatus.nhisContactPerson || '', nhisContactPhone: apiStatus.nhisContactPhone || '', nhisContactEmail: apiStatus.nhisContactEmail || '', nhisApiBaseUrl: apiStatus.apiBaseUrl || '', nhisApiClientId: apiStatus.clientId || '', nhisApiClientSecret: '', nhisApiTokenEndpoint: apiStatus.tokenEndpoint || '', nhisApiEligibilityEndpoint: apiStatus.eligibilityEndpoint || '', nhisApiCccEndpoint: apiStatus.cccEndpoint || '', nhisApiActive: Boolean(apiStatus.active ?? apiStatus.isActive) });
    } catch (err: any) {
      console.error('Failed to load NHIS config:', err);
      setError(err.response?.data?.message || 'Failed to load NHIS configuration');
    } finally { setIsLoading(false); }
  };

  const saveNHISConfig = async () => {
    setIsLoading(true);
    setError(null);
    try {
      await api.put('/settings/nhis/config', { nhisApiBaseUrl: formData.nhisApiBaseUrl, nhisApiClientId: formData.nhisApiClientId, nhisApiClientSecret: formData.nhisApiClientSecret || undefined, nhisApiTokenEndpoint: formData.nhisApiTokenEndpoint, nhisApiEligibilityEndpoint: formData.nhisApiEligibilityEndpoint, nhisApiCccEndpoint: formData.nhisApiCccEndpoint, nhisApiActive: formData.nhisApiActive, nhisFacilityCode: formData.nhisFacilityCode, nhisFacilityType: formData.nhisFacilityType, nhisAccreditationNumber: formData.nhisAccreditationNumber, nhisContactPerson: formData.nhisContactPerson, nhisContactPhone: formData.nhisContactPhone, nhisContactEmail: formData.nhisContactEmail });
      setHasChanges(false);
      success('NHIS Configuration Updated', 'NHIS settings saved successfully');
    } catch (err: any) {
      console.error('Failed to save NHIS config:', err);
      setError(err.response?.data?.message || 'Failed to save NHIS configuration');
      toastError('Save Failed', err.response?.data?.message || 'Failed to save NHIS configuration');
    } finally { setIsLoading(false); }
  };

  const testNHISConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const response = await api.post('/settings/nhis/test-connection');
      const result = response.data?.data || response.data;
      const message = result?.message || 'NHIS API connection successful';
      setTestResult({ success: response.data?.success ?? true, message });
      success('Connection Test', message);
    } catch (err: any) {
      const errorMsg = err.response?.data?.message || 'Connection failed';
      setTestResult({ success: false, message: errorMsg });
      toastError('Connection Failed', errorMsg);
    } finally { setIsTesting(false); }
  };

  useEffect(() => { loadNHISConfig(); loadClaimItConfig(); }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveNHISConfig();
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const newValue = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    setFormData(prev => ({ ...prev, [name]: newValue }));
    setHasChanges(true);
  };

  const handleReset = () => { loadNHISConfig(); setHasChanges(false); setTestResult(null); };

  if (isLoading && !formData.nhisFacilityCode) {
    return (<div className="w-full space-y-3"><div className="bg-[var(--bg-card)] rounded-xl p-6 border border-[var(--border-color)] text-center"><Loader className="w-8 h-8 animate-spin text-[var(--icon-cyan-text)] mx-auto mb-4" /><p className="text-[var(--text-secondary)] text-sm">Loading NHIS configuration...</p></div></div>);
  }

  const inputCls = "w-full px-3 py-2 text-[var(--text-primary)] bg-[var(--bg-main)] border border-[var(--border-color)] rounded-lg focus:ring-2 focus:ring-[var(--icon-cyan-text)] focus:border-[var(--icon-cyan-text)] focus:outline-none text-sm";
  const labelCls = "text-sm font-medium text-[var(--text-primary)] mb-1 block";

  return (
    <div className="w-full space-y-3">
      {error && (
        <div className="bg-[var(--icon-red-bg)] border border-[var(--border-color)] rounded-lg p-3"><div className="flex items-center gap-2 text-[var(--icon-red-text)] text-sm"><AlertCircle className="w-4 h-4 flex-shrink-0" /><span className="font-medium">Error:</span><span>{error}</span><button onClick={() => setError(null)} className="ml-auto"><X className="w-4 h-4" /></button></div></div>
      )}
      {testResult && (
        <div className={`rounded-lg p-3 border ${testResult.success ? 'bg-[var(--icon-green-bg)] border-[var(--border-color)]' : 'bg-[var(--icon-red-bg)] border-[var(--border-color)]'}`}><div className="flex items-center gap-2 text-sm">{testResult.success ? <CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" /> : <AlertCircle className="w-4 h-4 text-[var(--icon-red-text)]" />}<span className={testResult.success ? 'text-[var(--icon-green-text)]' : 'text-[var(--icon-red-text)]'}>{testResult.message}</span><button onClick={() => setTestResult(null)} className="ml-auto"><X className="w-4 h-4" /></button></div></div>
      )}

      {/* Header row — replaces the standalone header card */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2"><Shield className="w-4 h-4 text-[var(--icon-cyan-text)]" /> NHIS Configuration</h3><p className="text-sm text-[var(--text-secondary)] mt-0.5">Configure NHIS settings for billing and claims processing.</p></div>
        {formData.nhisApiActive && (<span className="text-[var(--icon-green-text)] font-medium text-sm inline-flex items-center gap-1 shrink-0"><CheckCircle className="w-3 h-3" /> Integration Active</span>)}
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--border-color)]">
          <h4 className="text-sm font-semibold text-[var(--text-primary)] mb-3">Facility Information</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div><label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1"><Building className="w-4 h-4 text-[var(--icon-cyan-text)]" /> Facility Code *</label><input type="text" name="nhisFacilityCode" value={formData.nhisFacilityCode} onChange={handleChange} className={inputCls} placeholder="GH-12345" /><p className="text-xs text-[var(--text-tertiary)] mt-1">Your NHIS facility code</p></div>
            <div><label className={labelCls}>Facility Type</label><select name="nhisFacilityType" value={formData.nhisFacilityType} onChange={handleChange} className={inputCls}>{facilityTypes.map(type => (<option key={type} value={type}>{({ CHPS: 'CHPS (NHIS Level 10)', Tertiary: 'Tertiary Hospital (NHIS Level 1)', Secondary: 'Secondary Hospital (NHIS Level 2)', Primary: 'Primary Hospital (NHIS Level 3)', Clinic: 'Clinic (NHIS Level 6)', Health_Center: 'Health Centre (NHIS Level 4)', Maternity_Home: 'Maternity Home (NHIS Level 5)' } as Record<string, string>)[type] || type.replace('_', ' ')}</option>))}</select></div>
            <div><label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1"><FileText className="w-4 h-4 text-[var(--icon-cyan-text)]" /> Accreditation Number *</label><input type="text" name="nhisAccreditationNumber" value={formData.nhisAccreditationNumber} onChange={handleChange} className={inputCls} placeholder="ACC-2024-001" /></div>
            <div><label className={labelCls}>Contact Person</label><input type="text" name="nhisContactPerson" value={formData.nhisContactPerson || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className={labelCls}>Contact Phone</label><input type="tel" name="nhisContactPhone" value={formData.nhisContactPhone || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className={labelCls}>Contact Email</label><input type="email" name="nhisContactEmail" value={formData.nhisContactEmail || ''} onChange={handleChange} className={inputCls} /></div>
          </div>
        </div>

        <div className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--border-color)]">
          <h4 className="text-sm font-semibold text-[var(--text-primary)] mb-3">API Configuration</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2"><label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1"><Globe className="w-4 h-4 text-[var(--icon-cyan-text)]" /> API Base URL</label><input type="url" name="nhisApiBaseUrl" value={formData.nhisApiBaseUrl || ''} onChange={handleChange} className={inputCls} placeholder="https://api.nhis.gov.gh/v1" /></div>
            <div><label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1"><Key className="w-4 h-4 text-[var(--icon-cyan-text)]" /> Client ID</label><input type="text" name="nhisApiClientId" value={formData.nhisApiClientId || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1"><Key className="w-4 h-4 text-[var(--icon-cyan-text)]" /> Client Secret</label><input type="password" name="nhisApiClientSecret" value={formData.nhisApiClientSecret || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className={labelCls}>Token Endpoint</label><input type="url" name="nhisApiTokenEndpoint" value={formData.nhisApiTokenEndpoint || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className={labelCls}>Eligibility Endpoint</label><input type="url" name="nhisApiEligibilityEndpoint" value={formData.nhisApiEligibilityEndpoint || ''} onChange={handleChange} className={inputCls} /></div>
            <div><label className={labelCls}>CCC Endpoint</label><input type="url" name="nhisApiCccEndpoint" value={formData.nhisApiCccEndpoint || ''} onChange={handleChange} className={inputCls} /></div>
          </div>
        </div>

        <div className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--border-color)] space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">CLAIM-it Claims Server</h4>
              <p className="text-xs text-[var(--text-secondary)] mt-1">Configure the NHIS claims adjudication server used when submitting finalized claims. These settings are separate from eligibility and CCC API credentials.</p>
            </div>
            <span className={`text-xs font-semibold rounded-full px-2 py-1 ${claimItForm.enabled ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : 'bg-[var(--bg-main)] text-[var(--text-secondary)]'}`}>{claimItForm.enabled ? 'Live submission enabled' : 'Live submission disabled'}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className={labelCls}>CLAIM-it Server URL</label>
              <input type="url" className={inputCls} value={claimItForm.baseUrl} onChange={e => setClaimItForm(v => ({ ...v, baseUrl: e.target.value }))} placeholder="https://claims-server.example" />
              <p className="text-xs text-[var(--text-tertiary)] mt-1">Enter the server host or the /json-api or /xml-api endpoint.</p>
            </div>
            <div>
              <label className={labelCls}>CLAIM-it Username</label>
              <input type="text" autoComplete="off" className={inputCls} value={claimItForm.username} onChange={e => setClaimItForm(v => ({ ...v, username: e.target.value }))} />
            </div>
            <div>
              <label className={labelCls}>CLAIM-it Password</label>
              <input type="password" autoComplete="new-password" className={inputCls} value={claimItForm.password} onChange={e => setClaimItForm(v => ({ ...v, password: e.target.value }))} placeholder={claimItPasswordConfigured ? 'Saved securely — enter a new password to replace' : 'Enter CLAIM-it password'} />
              <p className="text-xs text-[var(--text-tertiary)] mt-1">{claimItPasswordConfigured ? 'A password is already saved. Leave blank to keep it.' : 'Password has not been configured.'}</p>
            </div>
            <div>
              <label className={labelCls}>Submission Format</label>
              <select className={inputCls} value={claimItForm.format} onChange={e => setClaimItForm(v => ({ ...v, format: e.target.value as 'json' | 'xml' }))}>
                <option value="json">JSON API</option>
                <option value="xml">XML API</option>
              </select>
            </div>
            <div className="flex items-center gap-3 rounded-lg border border-[var(--border-color)] p-3">
              <input id="claimit-enabled" type="checkbox" checked={claimItForm.enabled} onChange={e => setClaimItForm(v => ({ ...v, enabled: e.target.checked }))} className="h-4 w-4 accent-[var(--icon-cyan-text)]" />
              <label htmlFor="claimit-enabled" className="text-sm text-[var(--text-primary)]">Enable live claim submission</label>
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-main)] p-3 text-xs text-[var(--text-secondary)]">
            Credentials are encrypted before they are saved. The password is never displayed again. Testing only checks the CLAIM-it login/token handshake; it does not send or change claims. Keep live submission disabled until the connection and claim mapping have been verified.
          </div>
          {claimItResult && <div className={`rounded-lg border p-3 text-sm ${claimItResult.ok ? 'bg-[var(--icon-green-bg)] text-[var(--icon-green-text)]' : 'bg-[var(--icon-red-bg)] text-[var(--icon-red-text)]'}`}>{claimItResult.message}</div>}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-color)] pt-3">
            <button type="button" onClick={testClaimItConnection} disabled={claimItTesting || !claimItPasswordConfigured && !claimItForm.password} className="px-3 py-1.5 border border-[var(--border-color)] rounded-lg text-sm text-[var(--text-primary)] disabled:opacity-50">{claimItTesting ? 'Testing...' : 'Test Saved Connection'}</button>
            <button type="button" onClick={saveClaimItConfig} disabled={claimItSaving} className="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] disabled:opacity-50">{claimItSaving ? 'Saving...' : 'Save CLAIM-it Settings'}</button>
          </div>
        </div>

        <div className="bg-[var(--bg-card)] rounded-xl p-3 border border-[var(--border-color)]">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div><h4 className="text-sm font-semibold text-[var(--text-primary)] mb-1">NHIS Integration Status</h4><p className="text-sm text-[var(--text-secondary)]">{formData.nhisApiActive ? 'NHIS claims and billing are currently enabled' : 'NHIS integration is currently disabled'}</p></div>
            <label className="flex items-center gap-3 cursor-pointer">
              <div className="relative"><input type="checkbox" name="nhisApiActive" checked={formData.nhisApiActive} onChange={handleChange} className="sr-only" /><div className={`w-10 h-5 rounded-full transition-colors ${formData.nhisApiActive ? 'bg-[var(--icon-green-text)]' : 'bg-[var(--bg-main)]'}`}></div><div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${formData.nhisApiActive ? 'transform translate-x-5' : ''}`}></div></div>
              <div className="flex items-center gap-2">{formData.nhisApiActive ? (<><CheckCircle className="w-4 h-4 text-[var(--icon-green-text)]" /><span className="text-sm font-medium text-[var(--icon-green-text)]">Active</span></>) : (<span className="text-sm font-medium text-[var(--text-secondary)]">Inactive</span>)}</div>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-3 pt-3 border-t border-[var(--border-color)]">
          <div className="flex gap-2">
            <button type="button" onClick={testNHISConnection} disabled={isTesting} className="flex items-center gap-2 px-3 py-1.5 border border-[var(--border-color)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-main)] disabled:opacity-50 text-sm font-medium transition-colors">{isTesting ? <Loader className="w-4 h-4 animate-spin" /> : <TestTube className="w-4 h-4" />}{isTesting ? 'Testing...' : 'Test Connection'}</button>
            {hasChanges && (<button type="button" onClick={handleReset} disabled={isLoading} className="px-3 py-1.5 border border-[var(--border-color)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-main)] disabled:opacity-50 text-sm font-medium transition-colors">Discard Changes</button>)}
          </div>
          <button type="submit" disabled={isLoading || !hasChanges} className="flex items-center gap-2 px-4 py-1.5 bg-[var(--icon-cyan-bg)] text-[var(--icon-cyan-text)] rounded-lg hover:bg-[var(--icon-cyan-text)] hover:text-white disabled:opacity-50 text-sm font-medium transition-colors">{isLoading ? <Loader className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{isLoading ? 'Saving...' : 'Save Configuration'}</button>
        </div>
      </form>
    </div>
  );
}
