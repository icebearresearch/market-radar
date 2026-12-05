import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export type Statement = { sql: string; params: (string | number | null)[] };
const rowsSchema = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])));
export async function siteRequest(path: string, init: RequestInit = {}) {
  const origin = process.env.RADAR_DATA_URL;
  const token = process.env.RADAR_DATA_TOKEN;
  if (!origin || !token) throw new Error('Sites data service is not configured');
  const response = await fetch(new URL(path, origin), {
    ...init, redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: { 'Content-Type': 'application/json', 'OAI-Sites-Authorization': `Bearer ${token}`, ...init.headers },
  });
  if (!response.ok) throw new Error(`Data service HTTP ${response.status}`);
  return response;
}

/** Both implementations execute each batch atomically. Remote writes are never retried blindly. */
export class Database {
  private local: DatabaseSync | null;
  constructor(path: string, schema: string) {
    this.local = process.env.RADAR_DATA_URL ? null : this.open(path, schema);
  }
  private open(path: string, schema: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA journal_mode=WAL; ${schema}`);
    return db;
  }
  async batch(statements: Statement[]) {
    if (!this.local) {
      const response = await siteRequest('/query', { method: 'POST', body: JSON.stringify({ statements }) });
      return z.array(rowsSchema).parse(await response.json());
    }
    this.local.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(({ sql, params }) => rowsSchema.parse(this.local?.prepare(sql).all(...params)));
      this.local.exec('COMMIT');
      return results;
    } catch (error) { this.local.exec('ROLLBACK'); throw error; }
  }
  async rows(sql: string, ...params: Statement['params']) { return (await this.batch([{ sql, params }]))[0] ?? []; }
  async one(sql: string, ...params: Statement['params']) { return (await this.rows(sql, ...params))[0]; }
  close() { this.local?.close(); }
}
