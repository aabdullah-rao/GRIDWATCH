import 'reflect-metadata';
import { fileURLToPath } from 'node:url';
import { DataSource } from 'typeorm';
import env from './env.js';

const databaseDir = fileURLToPath(new URL('../database/', import.meta.url))
  .replaceAll('\\', '/');

export default new DataSource({
  type: 'postgres',
  host: env.DB_HOST,
  ssl: env.DB_SSL ? { rejectUnauthorized: true } : false,
  port: env.DB_PORT,
  database: env.DB_NAME,
  username: env.DB_USER,
  password: env.DB_PASSWORD,
  entities: [databaseDir + 'entities/**/*.entity.js'],
  migrations: [databaseDir + 'migrations/**/*.js'],
  migrationsTableName: 'typeorm_migrations',
  installExtensions: false,
  poolErrorHandler: (error) => console.error('PostgreSQL pool error.', error.code),
  synchronize: false,
  dropSchema: false,
  migrationsRun: false,
});
