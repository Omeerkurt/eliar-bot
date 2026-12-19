import { existsSync, readFileSync } from 'fs';
import { defineConfig } from 'drizzle-kit';

function getDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (!existsSync('.env')) return '';
  const line = readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith('DATABASE_URL='));
  return line
    ? line.trim().slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
    : '';
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  dbCredentials: {
    url: getDatabaseUrl(),
  },
});