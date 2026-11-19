import { neon } from '@neondatabase/serverless';
import { SCHEMA_STATEMENTS } from './schema';

let client: ReturnType<typeof neon> | null = null;
function sql() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    client = neon(url);
  }
  return client;
}

// Creates or upgrades the tables once per server instance (every statement is safe to repeat).
let setup: Promise<void> | null = null;
function ensureSchema() {
  if (!setup) {
    setup = (async () => {
      for (const s of SCHEMA_STATEMENTS) await (sql() as any).query(s);
    })().catch((e) => {
      setup = null;
      throw e;
    });
  }
  return setup;
}

// 42P01 = table does not exist, 42703 = column does not exist
const needsSetup = (e: any) =>
  e?.code === '42P01' || e?.code === '42703' || /(relation|column) ".*" (of relation ".*" )?does not exist/i.test(String(e?.message || ''));

/** Tagged template: q`SELECT * FROM media WHERE id = ${id}` */
export async function q<T = any>(strings: TemplateStringsArray, ...values: any[]): Promise<T[]> {
  const run = async () => (await (sql() as any)(strings, ...values)) as T[];
  try {
    return await run();
  } catch (e) {
    if (!needsSetup(e)) throw e;
    await ensureSchema();
    return run();
  }
}

/** Plain text query with $1, $2 ... placeholders. */
export async function qp<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const run = async () => (await (sql() as any).query(text, params)) as T[];
  try {
    return await run();
  } catch (e) {
    if (!needsSetup(e)) throw e;
    await ensureSchema();
    return run();
  }
}
