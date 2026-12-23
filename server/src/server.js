import { startMonitor } from './services/sla-tracking.service.js';
import { once } from 'node:events';
import { validateAuthConfig } from './utils/jwt.js';
import app from './app.js';
import env from './config/env.js';
import dataSource from './config/data-source.js';

const closeDatabase = async () => {
  if (!dataSource.isInitialized) return;

  try {
    await dataSource.destroy();
    console.log('PostgreSQL connection closed.');
  } catch (error) {
    console.error('Database shutdown failed.', error.code);
    process.exitCode = 1;
  }
};

try {
  validateAuthConfig();
  await dataSource.initialize();
  const server = app.listen(env.PORT, env.NODE_ENV === 'production' ? '0.0.0.0' : undefined);
  await once(server, 'listening');
  console.log(`GridWatch listening on port ${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);

  const stopMonitor = startMonitor();
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopMonitor();
    console.log(`${signal} received. Shutting down server...`);
    server.close(closeDatabase);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  console.error('GridWatch startup failed.', error.code ?? error.name);
  process.exitCode = 1;
  await closeDatabase();
}
