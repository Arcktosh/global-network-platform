import pg from 'pg';
import {assertReady} from '../src/readiness.js';

const url = new URL(process.env.DATABASE_URL ?? '');
if (process.env.CONFIRM_DISPOSABLE_RESTORE !== 'YES' ||
    url.hostname !== 'localhost' || url.username !== 'gnp_runtime' ||
    url.pathname !== '/gnp_restore_ci' || url.search) {
  throw new Error('Use the disposable CI restore database and runtime role');
}

const db = new pg.Client({connectionString:url.href});
await db.connect();
try {
  await assertReady(db);
  await db.query('BEGIN');
  try {
    await db.query('UPDATE accounts SET balance=balance WHERE false');
    throw new Error('Restored runtime account mutation privilege');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === '42501')) throw error;
  } finally {
    await db.query('ROLLBACK');
  }
} finally {
  await db.end();
}
