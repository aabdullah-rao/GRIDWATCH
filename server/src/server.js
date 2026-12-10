import app from './app.js';
import env from './config/env.js';
import pool from './config/db.js';

const server = app.listen(env.PORT, () => {
  console.log(`GridWatch API running at http://localhost:${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);
});

const shutdown = async (signal) => {
  console.log(`${signal} received. Shutting down server...`);

  server.close(async () => {
    try {
      await pool.end();
      console.log('PostgreSQL pool closed.');
      process.exit(0);
    } catch (error) {
      console.error('Error closing PostgreSQL pool:', error.message);
      process.exit(1);
    }
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));