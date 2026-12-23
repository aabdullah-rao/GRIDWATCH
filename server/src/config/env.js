import dotenv from 'dotenv';

dotenv.config();

function booleanSetting(name) {
  const value = process.env[name] ?? 'false';
  if (value !== 'true' && value !== 'false') throw new Error(`Invalid ${name} configuration.`);
  return value === 'true';
}

if (process.env.AUDIT_REQUIRED !== undefined && !['true', 'false'].includes(process.env.AUDIT_REQUIRED)) {
  throw new Error('Invalid audit configuration.');
}

const env = {
  WORK_ORDER_SCOPES: process.env.WORK_ORDER_SCOPES,
  OUTAGE_SCOPES: process.env.OUTAGE_SCOPES,
  AUDIT_REQUIRED: process.env.AUDIT_REQUIRED === 'true',
  NODE_ENV: process.env.NODE_ENV || 'development',
  SERVE_CLIENT: booleanSetting('SERVE_CLIENT'),
  TRUST_ONE_PROXY: booleanSetting('TRUST_ONE_PROXY'),
  DB_SSL: booleanSetting('DB_SSL'),
  PORT: Number(process.env.PORT) || 5000,
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',

  JWT_SECRET: process.env.JWT_SECRET,
  JWT_ISSUER: process.env.JWT_ISSUER,
  JWT_AUDIENCE: process.env.JWT_AUDIENCE,
  LOGIN_RATE_LIMIT: Number(process.env.LOGIN_RATE_LIMIT ?? 10),
  LOGIN_WINDOW_SECONDS: Number(process.env.LOGIN_WINDOW_SECONDS ?? 900),

  DB_HOST: process.env.DB_HOST || 'localhost',
  DB_PORT: Number(process.env.DB_PORT) || 5432,
  DB_NAME: process.env.DB_NAME || 'gridwatch',
  DB_USER: process.env.DB_USER || 'postgres',
  DB_PASSWORD: process.env.DB_PASSWORD || '',
};

export default env;
