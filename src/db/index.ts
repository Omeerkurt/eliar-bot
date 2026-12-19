import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function buildSslConfig(databaseUrl: string): PoolConfig['ssl'] {
  const lower = databaseUrl.toLowerCase();
  const isLocal =
    lower.includes('localhost') || lower.includes('127.0.0.1') || lower.includes('@postgres:');

  if (lower.includes('sslmode=disable') || (isLocal && !lower.includes('sslmode=require'))) {
    return undefined;
  }
  if (lower.includes('sslmode=verify-full')) {
    return { rejectUnauthorized: true };
  }
  if (
    lower.includes('sslmode=require') ||
    lower.includes('sslmode=no-verify') ||
    lower.includes('.neon.tech') ||
    lower.includes('.render.com') ||
    lower.includes('.supabase.co') ||
    !isLocal
  ) {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    const config: PoolConfig = databaseUrl
      ? {
          connectionString: databaseUrl,
          ssl: buildSslConfig(databaseUrl),
          max: 10,
          connectionTimeoutMillis: 15000,
          idleTimeoutMillis: 30000,
        }
      : {
          host: process.env['SQL_HOST'],
          user: process.env['SQL_USER'],
          password: process.env['SQL_PASSWORD'],
          database: process.env['SQL_DB_NAME'],
          max: 10,
          connectionTimeoutMillis: 15000,
          idleTimeoutMillis: 30000,
        };

    if (databaseUrl) {
      console.log(
        `PostgreSQL havuzu DATABASE_URL üzerinden başlatılıyor (SSL: ${config.ssl ? 'aktif' : 'kapalı'}).`,
      );
    } else if (process.env['SQL_HOST']) {
      console.log('PostgreSQL havuzu SQL_HOST üzerinden başlatılıyor.');
    } else {
      console.warn('Uyarı: Ne DATABASE_URL ne de SQL_HOST ortam değişkeni tanımlı!');
    }

    global._postgresPool = new Pool(config);

    global._postgresPool.on('error', (err) => {
      console.error('Beklenmeyen PostgreSQL havuz hatası:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
