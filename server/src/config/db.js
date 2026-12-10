import pg from 'pg';
import env from './env.js';

const { Pool } = pg;

const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
});

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error.message);
});

export const testDatabaseConnection = async () => {
  const result = await pool.query('SELECT NOW() AS current_time');

  return {
    connected: true,
    currentTime: result.rows[0].current_time,
  };
};

export default pool;