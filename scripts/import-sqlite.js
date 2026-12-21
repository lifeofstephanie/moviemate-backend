import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openDatabase, transaction } from "../models/database.js";

// Both column lists are fixed internal schema identifiers. Row values are always bound parameters.
const mappings = [
  ["users", "uid,email,displayName,createdAt,passwordHash,recoveryHash,profileImage,preferences,socialIdentity",
    "uid,email,display_name,created_at,password_hash,recovery_hash,profile_image,preferences,social_identity"],
  ["sessions", "digest,uid,expires", "digest,uid,expires"],
  ["watchlist", "uid,mediaType,id,category,addedAt,item", "uid,media_type,id,category,added_at,item"],
  ["oauth_requests", "state,provider,verifier,expires", "state,provider,verifier,expires"],
];

export async function importSqlite(pool, filename) {
  const source = new DatabaseSync(filename, { readOnly: true });
  try {
    source.exec("BEGIN");
    return await transaction(pool, async client => {
      await client.query("LOCK TABLE data_migrations,users,sessions,watchlist,oauth_requests IN EXCLUSIVE MODE");
      const marker = await client.query("SELECT 1 FROM data_migrations WHERE name='legacy-sqlite-v1'");
      if (marker.rowCount) return { alreadyImported: true };
      const counts = {};
      for (const [table, oldColumns, newColumns] of mappings) {
        if ((await client.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount) {
          throw new Error("Import requires an empty MovieMate database. Existing data was preserved.");
        }
        const columns = oldColumns.split(",");
        const params = columns.map((_, index) => "$" + (index + 1)).join(",");
        const insert = `INSERT INTO ${table} (${newColumns}) VALUES (${params})`;
        counts[table] = 0;
        for (const row of source.prepare(`SELECT ${oldColumns} FROM ${table} ORDER BY rowid`).iterate()) {
          await client.query(insert, columns.map(name => row[name]));
          counts[table]++;
        }
      }
      await client.query("INSERT INTO data_migrations(name) VALUES ('legacy-sqlite-v1')");
      return counts;
    });
  } finally {
    source.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = await openDatabase();
  try {
    console.log("SQLite import:", await importSqlite(db, process.argv[2] || "data/moviemate.sqlite"));
  } catch (error) {
    console.error("Import failed:", error.code || error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
