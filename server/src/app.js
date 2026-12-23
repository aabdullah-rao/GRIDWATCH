import shiftRoutes from './routes/shift.routes.js';
import slaRoutes from './routes/sla.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import auditRoutes from './routes/audit.routes.js';
import registration from './routes/registration.routes.js';
import reports from './routes/report.routes.js';
import dashboard from './routes/dashboard.routes.js';
import notifications from './routes/notification.routes.js';
import maintenance from './routes/maintenance.routes.js';
import inspections from './routes/inspection.routes.js';
import workOrders from './routes/work-order.routes.js';
import express from 'express';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import env from './config/env.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import serviceAreaRoutes from './routes/service-area.routes.js';
import { createOutageRouter } from './routes/outage.routes.js';
import { reportedOutages, reportedStatusHistory } from './services/outage-authorization.service.js';
import assetRoutes from './routes/asset.routes.js';
import infrastructureLookups from './routes/infrastructure-lookup.routes.js';
import crewRoutes from './routes/crew.routes.js';
import healthRoutes from './routes/health.routes.js';
import notFound from './middleware/notFound.middleware.js';
import errorHandler from './middleware/error.middleware.js';
import { writeAudit } from './services/audit.service.js';

const app = express();
if (env.TRUST_ONE_PROXY) app.set('trust proxy', 1);
if (env.AUDIT_REQUIRED) app.locals.employeeAudit = writeAudit;

app.use(helmet());
app.use('/api/auth', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(cors({
  origin: (origin, done) => done(null, origin === env.FRONTEND_URL),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-GridWatch-Request', 'If-Match'],
}));

// Omit URLs, headers and bodies from request logs.
app.use(morgan(':method :status :response-time ms'));
app.use('/api/auth', authRoutes);
app.use('/api/registration', registration);
app.use('/api/reports', reports);
app.use('/api/dashboard', dashboard);
app.use('/api/notifications', notifications);
app.use('/api/shift-handover', shiftRoutes);
app.use('/api/sla', slaRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/users', userRoutes);
app.use('/api/service-areas', serviceAreaRoutes);
app.use('/api/crews', crewRoutes);
app.use('/api/work-orders', workOrders);
app.use('/api/maintenance-plans', maintenance);
app.use('/api/inspections', inspections);
app.use('/api', infrastructureLookups);
app.use('/api/assets', assetRoutes);
app.use('/api/outages', createOutageRouter({
  workflow: true,
  visibleIds: reportedOutages,
  disclosure: { 'status-history': reportedStatusHistory },
  writeAudit,
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/api', healthRoutes);

if (env.SERVE_CLIENT) {
  const dist = fileURLToPath(new URL('../../client/dist/', import.meta.url));
  app.use('/api', notFound);
  app.use(express.static(dist, { redirect: false }));
  app.get('/{*path}', (req, res, next) => {
    if (extname(req.path) || !req.accepts('html')) return next();
    res.sendFile('index.html', { root: dist });
  });
}

app.use(notFound);
app.use(errorHandler);

export default app;
