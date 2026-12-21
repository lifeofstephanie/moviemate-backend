import { randomUUID } from "node:crypto";
import { createPool, openDatabase } from "../models/database.js";

export async function testDatabase(t) {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Set TEST_DATABASE_URL to a PostgreSQL test database.");
  // Separate schemas let test files and concurrent test runs share a database.
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const admin = createPool(url);
  await admin.query(`CREATE SCHEMA ${schema}`);
  let db;
  async function reconnect() {
    if (db) await db.end();
    db = await openDatabase(url, { options: "-c search_path=" + schema });
    return db;
  }
  t.after(async () => {
    try {
      if (db) await db.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally { await admin.end(); }
  });
  return { db: await reconnect(), reconnect };
}
