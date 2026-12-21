import { readFile } from "node:fs/promises";
import pg from "pg";

export function createPool(connectionString, options = {}) {
  if (!connectionString) throw new Error("Set DATABASE_URL to a PostgreSQL connection URL.");
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 8000, ...options });
  pool.on("error", error => console.error("PostgreSQL connection error:", error.code || error.name));
  return pool;
}

export async function transaction(pool, work) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); }
    catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function openDatabase(url = process.env.DATABASE_URL, options) {
  const db = createPool(url, options);
  try {
    const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
    await transaction(db, async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('moviemate-schema'))");
      await client.query(schema);
    });
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}
