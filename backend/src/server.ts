import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import medicineRoutes from './routes/medicines';
import categoryRoutes from './routes/categories';
import batchRoutes from './routes/batches';
import authRoutes from './routes/auth';
import supplierRoutes from './routes/suppliers';
import inventoryRoutes from './routes/inventory';
import alertRoutes from './routes/alerts';
import reportRoutes from './routes/reports';
import auditRoutes from './routes/audit';
import purchaseRoutes from './routes/purchases';
import userRoutes from './routes/users';
import adminRoutes from './routes/admin';
import settingsRoutes from './routes/settings';
import prisma from './lib/prisma';
import { sendApiError } from './lib/api';
import { requireAuth, validateJwtSecret } from './auth';
import { validateMfaEncryptionKey } from './mfa';

dotenv.config();
validateJwtSecret();

function validateRuntimeConfiguration() {
  if (process.env.NODE_ENV !== 'production') return;

  const jwtSecret = process.env.JWT_SECRET ?? '';
  if (jwtSecret.length < 32 || jwtSecret === 'replace-with-a-long-random-secret') {
    throw new Error('Production JWT_SECRET must be a unique secret of at least 32 characters');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('Production DATABASE_URL is required');
  }
  if (!process.env.FRONTEND_URLS && !process.env.FRONTEND_URL) {
    throw new Error('Production FRONTEND_URLS or FRONTEND_URL is required');
  }
  if (process.env.REQUIRE_PRIVILEGED_MFA !== 'true') {
    throw new Error('Production REQUIRE_PRIVILEGED_MFA must be true');
  }
  validateMfaEncryptionKey();
}

validateRuntimeConfiguration();

export const app = express();
const port = process.env.PORT || 5000;
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
  throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 5');
}
const allowedOrigins = (
  process.env.FRONTEND_URLS ?? process.env.FRONTEND_URL ?? 'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => {
    try {
      return new URL(origin.includes('://') ? origin : `https://${origin}`).origin;
    } catch {
      throw new Error('FRONTEND_URLS must contain valid origins or hostnames');
    }
  });
function positiveIntegerSetting(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const RATE_LIMIT_WINDOW_MS = positiveIntegerSetting('RATE_LIMIT_WINDOW_MS', 60_000);
const RATE_LIMIT_MAX_REQUESTS = positiveIntegerSetting('RATE_LIMIT_MAX_REQUESTS', 200);
const requestCounts = new Map<string, { count: number; windowStart: number }>();

app.disable('x-powered-by');
app.set('trust proxy', trustProxyHops);
app.use((_req, res, next) => {
  res.setHeader('X-Request-Id', crypto.randomUUID());
  next();
});
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
}));
app.use((req, res, next) => {
  if (req.path === '/health' || req.path === '/health/live') {
    next();
    return;
  }
  const rateLimitKey = `${req.ip ?? req.socket.remoteAddress ?? 'unknown'}:${req.path}`;

  const now = Date.now();
  const currentWindow = requestCounts.get(rateLimitKey) ?? { count: 0, windowStart: now };

  if (now - currentWindow.windowStart > RATE_LIMIT_WINDOW_MS) {
    requestCounts.set(rateLimitKey, { count: 1, windowStart: now });
    next();
    return;
  }

  currentWindow.count += 1;
  requestCounts.set(rateLimitKey, currentWindow);

  if (currentWindow.count > RATE_LIMIT_MAX_REQUESTS) {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please retry later.',
      },
    });
    return;
  }

  next();
});
app.use(express.json({ limit: '100kb' }));

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', requireAuth, userRoutes);
app.use('/api/v1/medicines', requireAuth, medicineRoutes);
app.use('/api/v1/categories', requireAuth, categoryRoutes);
app.use('/api/v1/batches', requireAuth, batchRoutes);
app.use('/api/v1/purchases', requireAuth, purchaseRoutes);
app.use('/api/v1/suppliers', requireAuth, supplierRoutes);
app.use('/api/v1/inventory', requireAuth, inventoryRoutes);
app.use('/api/v1/alerts', requireAuth, alertRoutes);
app.use('/api/v1/reports', requireAuth, reportRoutes);
app.use('/api/v1/audit-logs', requireAuth, auditRoutes);
app.use('/api/v1/admin', requireAuth, adminRoutes);
app.use('/api/v1/settings', requireAuth, settingsRoutes);

app.get('/health/live', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    service: 'pharmasense-api',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/health', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', database: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.get('/', (req, res) => {
  res.send('PharmaSense API is running');
});

app.use('/api/v1', (_req, res) => {
  sendApiError(res, 404, 'ROUTE_NOT_FOUND', 'API endpoint not found');
});

app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    sendApiError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON');
    return;
  }
  next(err);
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
  });
}

process.on('SIGTERM', async () => {
  await prisma.$disconnect();
});
