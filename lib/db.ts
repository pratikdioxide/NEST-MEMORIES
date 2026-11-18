import { neon } from '@neondatabase/serverless';

let client: ReturnType<typeof neon> | null = null;
function sql() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    client = neon(url);
  }
  return client;
}

/** Tagged template: q`SELECT * FROM media WHERE id = ${id}` */
export async function q<T = any>(strings: TemplateStringsArray, ...values: any[]): Promise<T[]> {
  return (await (sql() as any)(strings, ...values)) as T[];
}

/** Plain text query with $1, $2 ... placeholders. */
export async function qp<T = any>(text: string, params: any[] = []): Promise<T[]> {
  return (await (sql() as any).query(text, params)) as T[];
}
