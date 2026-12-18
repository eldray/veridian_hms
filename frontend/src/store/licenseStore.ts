import { create } from 'zustand';
import { activateLicense, getLicenseStatus, setDevLicenseModules, type LicenseModule, type LicenseStatus } from '../api/license';
import { setLicensedModules } from '../config/access';

interface LicenseState {
  status: LicenseStatus | null;
  loaded: boolean;
  loadError: string | null;
  load: () => Promise<void>;
  activate: (key: string) => Promise<void>;
  setDevModules: (modules: LicenseModule[] | null) => Promise<void>;
  has: (module: LicenseModule) => boolean;
}

const apply = (status: LicenseStatus | null) => {
  // An unreadable status must never lock the app on its own; the API still enforces the licence.
  setLicensedModules(status && status.active ? status.modules : null);
};

export const useLicenseStore = create<LicenseState>((set, get) => ({
  status: null,
  loaded: false,
  loadError: null,
  load: async () => {
    try {
      const status = await getLicenseStatus();
      apply(status);
      set({ status, loaded: true, loadError: null });
    } catch (e: any) {
      apply(null);
      const code = e?.response?.status;
      set({ loaded: true, loadError: code === 404
        ? 'The server does not have the licence feature (404). Pull the latest code and restart the backend.'
        : code ? `The server answered ${code} when asked for the licence status.` : 'Could not reach the server to read the licence status. Is the backend running?' });
    }
  },
  activate: async (key) => {
    const status = await activateLicense(key);
    apply(status);
    set({ status, loaded: true });
  },
  setDevModules: async (modules) => {
    const status = await setDevLicenseModules(modules);
    apply(status);
    set({ status });
  },
  has: (module) => {
    const s = get().status;
    return !s || (s.active && s.modules.includes(module));
  },
}));

// The server answers 402 when this copy is not activated (for example the licence file was removed).
if (typeof window !== 'undefined') {
  window.addEventListener('license:required', () => { void useLicenseStore.getState().load(); });
}
