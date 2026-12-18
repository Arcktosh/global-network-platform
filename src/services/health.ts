import { pool } from '../db.js';
import { assertReady } from '../readiness.js';

export async function health() {
  await pool.query('SELECT 1');
  return { ok: true };
}
export async function readiness() {
  try {
    await assertReady(pool);
    return { ready: true };
  } catch {
    return { ready: false };
  }
}
