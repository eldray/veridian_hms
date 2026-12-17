import { create } from 'zustand';
import { activateLicense, getLicenseStatus, setDevLicenseModules, type LicenseModule, type LicenseStatus } from '../api/license';
import { setLicensedModules } from '../config/access';

interface LicenseState {
  status: LicenseStatus | null;
  loaded: boolean;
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
  load: async () => {
    try {
      const status = await getLicenseStatus();
      apply(status);
      set({ status, loaded: true });
    } catch {
      apply(null);
      set({ loaded: true });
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
