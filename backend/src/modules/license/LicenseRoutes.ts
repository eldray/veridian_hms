import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { protect, requireRole } from '../../middleware/authMiddleware';
import { LICENSE_MODULES, MODULE_LABELS } from './LicenseTypes';
import { LicenseManager } from './LicenseService';

export function createLicenseRoutes(manager: LicenseManager, _prisma: PrismaClient) {
  const router = Router();

  // Public: the login and activation screens need this before anyone can sign in.
  router.get('/status', async (_req, res) => {
    const status = await manager.status();
    res.json({ success: true, data: { ...status, catalogue: LICENSE_MODULES.map((id) => ({ id, label: MODULE_LABELS[id] })) } });
  });

  // First activation is open (nobody can sign in to an unactivated copy). Replacing a working licence,
  // for example to add a module, needs an administrator.
  router.post('/activate', async (req, res, next) => {
    const current = await manager.status();
    if (current.mode === 'production' && current.active) {
      protect(req, res, (err?: any) => (err ? next(err) : requireRole(['admin', 'super_admin'])(req, res, next)));
      return;
    }
    next();
  }, async (req, res) => {
    const key = String(req.body?.key || '').trim();
    if (!key) {
      res.status(400).json({ success: false, message: 'Enter the licence key.' });
      return;
    }
    const { saved, status } = await manager.activate(key);
    if (!saved) {
      res.status(400).json({ success: false, code: 'LICENSE_REJECTED', state: status.state, message: 'That licence key was not accepted. Check it was copied completely.' });
      return;
    }
    res.json({ success: true, data: status });
  });

  // Computers using this licence, so an administrator can free a seat (e.g. after replacing a PC).
  router.get('/workstations', protect, requireRole(['admin', 'super_admin']), (_req, res) => {
    res.json({ success: true, data: manager.workstations.list() });
  });
  router.delete('/workstations/:id', protect, requireRole(['admin', 'super_admin']), (req, res) => {
    const ok = manager.workstations.release(String(req.params.id));
    res.status(ok ? 200 : 404).json({ success: ok, message: ok ? 'Computer released.' : 'Computer not found.' });
  });

  // Development only: choose which modules are on, to test each one. Absent in production.
  router.put('/dev-modules', protect, requireRole(['admin', 'super_admin']), (req, res) => {
    if (process.env.NODE_ENV === 'production') {
      res.status(404).json({ success: false, message: 'Not found' });
      return;
    }
    const raw = req.body?.modules;
    try {
      manager.setDevModules(raw == null ? null : (LICENSE_MODULES.filter((m) => Array.isArray(raw) && raw.includes(m)) as any));
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
      return;
    }
    manager.status(true).then((status) => res.json({ success: true, data: status }));
  });

  return router;
}
