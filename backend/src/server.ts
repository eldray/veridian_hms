// server.ts or app.ts
import 'dotenv/config';
import express, { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cron from 'node-cron';
import { BackupService, cloudBackupService, readCloudConfig } from './modules/backup';
import routes from './app';
import { serveUploadFile } from './middleware/fileAccess';
import { requestId } from './middleware/requestId';
import { runDailyWardChargeJob } from './cron/wardChargeCron';
import { runOpdAttendanceAutoCloseJob } from './cron/opdAttendanceClosureCron';
import { initCounterService } from './services/CounterService';
import prisma from './core/database/prisma.client';
import { NotificationService } from './modules/notification/NotificationService';
import { toHttpError } from './utils/httpError';
import { startupGate, trackSeedProgress } from './middleware/startupGate';
import { parseListenConfig, startListeners } from './utils/listen';

const app = express();
const PORT = process.env.PORT || 5000;

// Authentication configuration preflight. Never print the secret itself.
// AuthService rejects missing/short secrets during token signing; warn at startup
// so the API does not appear healthy while every valid login fails with HTTP 500.
const configuredJwtSecret = process.env.JWT_SECRET;
if (!configuredJwtSecret || configuredJwtSecret.length < 32) {
  console.error(
    '🚨 Authentication configuration error: JWT_SECRET is missing or shorter than 32 characters. ' +
    'Set JWT_SECRET in the backend environment and restart the API; login/token generation will fail until corrected.'
  );
} else {
  console.log('🔐 JWT_SECRET configuration check passed');
}

const isDesktopApp = process.env.ELECTRON === 'true' && process.env.NODE_ENV === 'production';

// Correlates a user-visible failure with this request's log line.
app.use(requestId);

// Security middleware
app.use(
  helmet(
    isDesktopApp
      ? {
          // The desktop app serves the UI over plain http://127.0.0.1, so do not force https upgrades,
          // and allow blob:/data: image previews (patient photos, scans) used by the UI.
          contentSecurityPolicy: {
            useDefaults: true,
            directives: {
              'img-src': ["'self'", 'data:', 'blob:', 'https:'],
              'upgrade-insecure-requests': null,
            },
          },
          hsts: false,
        }
      : undefined
  )
);
// Only known UI origins may call the API from a browser. Requests without an
// Origin header (desktop shell, curl, same-origin) are still allowed.
// Additional trusted origins can be supplied with CORS_ALLOWED_ORIGINS.
// The Vite dev server origins are excluded from production builds.
const allowedOrigins = new Set([
  ...(process.env.NODE_ENV !== 'production'
    ? ['http://localhost:3000', 'http://127.0.0.1:3000']
    : []),
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  ...(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
]);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    return callback(null, allowedOrigins.has(origin));
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-Id'],
  exposedHeaders: ['X-Request-Id'],
  maxAge: 600,
}));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// API responses contain patient data, so browsers and intermediaries must not
// reuse them. Uploaded files set their own private cache header in the handler.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Development only: while the demo seed runs the server is already listening but not ready. It answers 503
// with the seed's progress (see middleware/startupGate.ts). Placed before the request logger so the desktop
// shell polling /api/health during a long seed does not flood the terminal.
app.use(startupGate);

// Logging. Search and filter query strings can contain patient names or MRNs,
// so the path is logged without the query string.
// @types/morgan types the token callback request as http.IncomingMessage, which
// has no originalUrl. Express requests do carry it, so read it defensively.
morgan.token('path', (req) => {
  const originalUrl = (req as unknown as { originalUrl?: string }).originalUrl;
  return (originalUrl || req.url || '').split('?')[0];
});
morgan.token('reqid', (req) => (req as unknown as { id?: string }).id || '-');
app.use(morgan(':remote-addr :method :path :status :res[content-length] - :response-time ms [:reqid]'));

// Uploaded patient, scan and document files are private health data. They are
// served through an authenticated route instead of express.static, so knowing
// a filename is not enough to download it. Login sets an HttpOnly cookie that
// lets <img> and <a> requests authenticate; API clients may use a bearer token.
const uploadFiles = Router();
uploadFiles.get('/:category/:filename', serveUploadFile);
app.use('/uploads', uploadFiles);
app.use('/api/uploads', uploadFiles);

// ── Desktop app: serve the built frontend from the same Express server ─────
// main.cjs loads the UI from http://127.0.0.1:<port>, so Express serves the Vite dist/ files.
// IMPORTANT: this must be registered synchronously and BEFORE the SPA fallback below. It used to be
// registered inside promise callbacks, i.e. after the fallback, so every /assets/*.js request got
// index.html back and the window stayed blank.
// Packaged layout: resources/backend/server.mjs -> resources/frontend/dist
const frontendDist =
  process.env.FRONTEND_DIST || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend', 'dist');

if (isDesktopApp) {
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    console.log(`🌐 Serving frontend from: ${frontendDist}`);
  } else {
    console.warn('⚠️  Frontend dist not found at:', frontendDist);
  }
}

// API routes
app.use('/api', routes);

// SPA fallback — serve index.html for client-side routes (React Router). Never for API/uploads/asset files.
if (isDesktopApp) {
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || path.extname(req.path)) return next();
    res.sendFile(path.join(frontendDist, 'index.html'), (err) => {
      if (err) next();
    });
  });
}

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
    requestId: req.id,
  });
});

// Global error handler
app.use((error: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  const { status, message, details } = toHttpError(error);
  // Expected client errors (404, 400, 409 ...) are not worth a stack trace in the log
  if (status >= 500) console.error(`🚨 [${req.id}] Global error handler:`, error);
  else console.warn(`⚠️  [${req.id}] ${req.method} ${req.originalUrl.split('?')[0]} -> ${status}: ${message}`);

  if (res.headersSent) return next(error);
  res.status(status).json({
    success: false,
    message,
    // Field-level reasons, so a form can say "Birth weight is required" instead of "Save failed".
    ...(details ? { details } : {}),
    requestId: req.id,
    ...(process.env.NODE_ENV === 'development' && status >= 500 && { stack: error.stack })
  });
});

// ✅ UPDATED: Function to run seed script safely
const runSeedScript = async () => {
  try {
    console.log('🌱 Checking if database needs seeding...');
    console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);

    // Import and run seed script
    const { seedDatabase } = await import('./seed/seedData');
    const result = await seedDatabase();

    const outcome = result as any;
    if (outcome?.success === false) {
      // seedDatabase reports a failed step by returning, not throwing; do not mistake that for "nothing to do"
      console.error(`❌ Database seeding did not complete: ${(outcome.errors || []).join('; ') || 'unknown error'}`);
    } else if (outcome.results?.testData?.success) {
      console.log('✅ New data was seeded successfully');
    } else {
      console.log('ℹ️ Database already has data, no seeding needed');
    }

    return result;
  } catch (error) {
    console.error('❌ Database seeding failed:', error);

    // Check if it's a "already seeded" error or a real error
    if (error instanceof Error && (
      error.message.includes('already seeded') ||
      error.message.includes('already exists') ||
      error.message.includes('Real data detected')
    )) {
      console.log('ℹ️  Database already seeded, continuing...');
      return { seeded: false, reason: 'already_exists' };
    } else {
      console.error('🚨 Serious seeding error, but continuing server startup...');
      return { seeded: false, reason: 'error', error: error instanceof Error ? error.message : String(error) };
    }
  }
};

// Start server and run seed script
const startServer = async () => {
  // ✅ Initialize Counter Service FIRST
  await initCounterService(prisma);
  console.log('✅ Counter Service initialized');

  // Seeding is always opt-in. In development, tsx watch restarts this process after
  // backend file changes; tying seeding to NODE_ENV would therefore rerun the seed
  // routine on every save/restart and can repeatedly reconcile reference catalogues.
  // Use `RUN_SEED=true` for a deliberate one-off startup seed, or `npm run seed`
  // from backend for an explicit manual seed. The installed desktop app never runs
  // the demo seed; first-run reference data is loaded by bootstrap.mjs from setup.
  const shouldRunSeed = !isDesktopApp && process.env.RUN_SEED === 'true';

  const listenConfig = parseListenConfig(process.env);

  const onListening = () => {
    console.log(`🏥 Hospital Management System API running on port ${PORT}`);
    console.log(`📚 API Documentation: ${listenConfig.tls ? 'https' : 'http'}://localhost:${PORT}/api/health`);
    console.log(`🔒 Transport: ${listenConfig.tls ? 'TLS' : 'plain HTTP'} on ${listenConfig.hosts ? listenConfig.hosts.join(', ') : 'all interfaces (development)'}`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`🌱 Auto-seeding: ${shouldRunSeed ? 'enabled' : 'disabled'}`);
    if (shouldRunSeed) console.log('⏳ Demo data is being prepared: the API answers 503 until that finishes.');

    // Additional info for development. Disabled by default so demo credentials
    // never appear in production logs or support bundles.
    if (process.env.SHOW_DEV_CREDENTIALS === 'true' && !isDesktopApp) {
      console.log('\n👤 Demo logins are listed in backend/src/seed/bulkGenerator.ts (npm run seed).');
    }
  };

  // Where and how to listen comes from the environment the desktop shell sets (see utils/listen.ts): this PC's own
  // address plus only the network adapter(s) the administrator chose, and TLS whenever other PCs can reach it. The
  // desktop app refuses plain HTTP anywhere but loopback. In development, with nothing set, Node's default
  // dual-stack bind is kept so `localhost` (IPv4 or IPv6) keeps working for the Vite proxy / ngrok.
  // Listening happens BEFORE the (slow) dev seed so clients get a 503 with progress instead of a refused
  // connection; startupGate keeps every API call out until the seed is done.
  const listeners = startListeners(app, listenConfig);
  await listeners.ready; // a busy port or an unbindable address ends the start-up with a clear message
  onListening();

  if (shouldRunSeed) {
    console.log('🔧 Running database initialization...');
    await trackSeedProgress(runSeedScript);
    console.log('✅ Database initialization finished: the API is ready');
  } else {
    console.log('🏭 Production: Skipping auto-seeding');
  }

  // 🕐 Schedule daily ward charge job at midnight (00:00) every day
  const wardChargeTask = cron.schedule('0 0 * * *', async () => {
    console.log('⏰ Running scheduled daily ward charge job...');
    await runDailyWardChargeJob();
  }, {
    timezone: 'UTC'
  });

  console.log('✅ Daily ward charge cron job scheduled for midnight UTC');

  // Close only clinically signed OPD attendances from prior Ghana calendar days.
  // Unfinalised visits remain open for staff review; active admissions are never touched.
  const opdAttendanceCloseTask = cron.schedule('0 2 * * *', async () => {
    console.log('⏰ Running 2:00 AM OPD attendance auto-closure...');
    await runOpdAttendanceAutoCloseJob(prisma);
  }, {
    timezone: 'Africa/Accra'
  });
  console.log('✅ OPD attendance auto-closure scheduled daily at 2:00 AM Africa/Accra');
  // Catch-up: a hospital PC is often switched off at 2:00 AM, which would skip the nightly run.
  // The job is idempotent (it only closes signed visits from before today), so run it shortly after startup too.
  setTimeout(() => {
    runOpdAttendanceAutoCloseJob(prisma).catch((err) => console.error('OPD auto-closure startup catch-up failed:', err));
  }, 60_000).unref();

  // Daily 07:00 (Ghana) staff notifications: low-stock alert and tomorrow's appointment reminders.
  // Reminders are idempotent (Appointment.reminderSent), so they also catch up shortly after startup.
  const runNotificationJobs = async (includeLowStock: boolean) => {
    const notifications = new NotificationService(prisma);
    try { await notifications.sendAppointmentReminders(); } catch (err) { console.error('Appointment reminder job failed:', err); }
    if (includeLowStock) {
      try { await notifications.sendLowStockAlerts(); } catch (err) { console.error('Low stock alert job failed:', err); }
    }
  };
  const notificationTask = cron.schedule('0 7 * * *', () => { void runNotificationJobs(true); }, { timezone: 'Africa/Accra' });
  console.log('✅ Low stock alerts and appointment reminders scheduled daily at 7:00 AM Africa/Accra');
  setTimeout(() => { void runNotificationJobs(false); }, 90_000).unref();

  // Automatic backups. A nightly backup is taken at 01:00 (Ghana time), and any backup not yet in
  // the cloud is encrypted and uploaded every 15 minutes, so it goes up as soon as the internet is
  // back. Off by default: switch on with BACKUP_CLOUD_ENABLED=true (see docs/CLOUD_BACKUP.md).
  const cloudCfg = readCloudConfig();
  const autoDaily = process.env.BACKUP_AUTO_DAILY ? process.env.BACKUP_AUTO_DAILY === 'true' : cloudCfg.enabled;
  const backupTasks: Array<{ stop: () => unknown }> = [];
  if (cloudCfg.enabled && cloudCfg.problems.length) console.error(`⚠️ Cloud backup is enabled but misconfigured: ${cloudCfg.problems.join('; ')}`);
  if (autoDaily) {
    backupTasks.push(cron.schedule('0 1 * * *', async () => {
      try {
        await new BackupService(prisma).createBackup(null);
        await cloudBackupService.syncPending();
      } catch (error) {
        console.error('Scheduled backup failed:', error);
      }
    }, { timezone: 'Africa/Accra' }));
    console.log('✅ Nightly database backup scheduled at 1:00 AM Africa/Accra');
    // Catch-up: if the PC was off at 1:00 AM and the newest backup is over 24 hours old, back up shortly after startup.
    setTimeout(() => {
      new BackupService(prisma).createBackupIfStale(24)
        .then(async (r) => { if (r) { console.log('✅ Catch-up backup taken after startup:', r.filename); await cloudBackupService.syncPending(); } })
        .catch((e) => console.error('Catch-up backup failed:', e));
    }, 120_000).unref();
  }
  if (cloudCfg.enabled && !cloudCfg.problems.length) {
    backupTasks.push(cron.schedule('*/15 * * * *', () => { cloudBackupService.syncPending().catch((e) => console.error('Cloud backup sync failed:', e)); }));
    cloudBackupService.syncPending().catch(() => undefined);
    console.log(`☁️ Encrypted cloud backup on: ${cloudCfg.bucket} (${cloudCfg.region}), retrying every 15 minutes`);
  }

  // Drain connections and close Prisma before exiting so scheduled work and
  // in-flight database queries are not killed mid-write.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received: shutting down the API...`);
    wardChargeTask.stop();
    opdAttendanceCloseTask.stop();
    notificationTask.stop();
    backupTasks.forEach((t) => t.stop());
    const forceExit = setTimeout(() => {
      console.error('Shutdown timed out after 10 seconds; exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceExit.unref();
    listeners.close().then(async () => {
      try {
        await prisma.$disconnect();
      } catch (error) {
        console.error('Prisma disconnect failed during shutdown:', error);
      } finally {
        process.exit(0);
      }
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
};

startServer().catch((err) => {
  // Surface the real reason (e.g. database unreachable) on stderr so the desktop shell can show it
  console.error('🚨 Failed to start server:', err?.message || err);
  process.exit(1);
});

export default app;