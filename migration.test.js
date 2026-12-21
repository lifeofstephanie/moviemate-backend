import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { testDatabase } from "./test-support/database.js";
import { importSqlite } from "./scripts/import-sqlite.js";

// A failure in the last table must preserve the source and leave all target tables empty.
test("imports all legacy rows atomically and skips a completed import", async t => {
  const { db } = await testDatabase(t);
  const dir = await mkdtemp(join(tmpdir(), "mm-import-"));
  const file = join(dir, "legacy.sqlite");
  const sqlite = new DatabaseSync(file);
  t.after(async () => { sqlite.close(); await rm(dir, { recursive: true, force: true }); });
  sqlite.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE users(uid,email,displayName,createdAt,passwordHash,recoveryHash,profileImage,preferences,socialIdentity);
    CREATE TABLE sessions(digest,uid,expires);
    CREATE TABLE watchlist(uid,mediaType,id,category,addedAt,item);
    CREATE TABLE oauth_requests(state,provider,verifier,expires);
  `);
  const uid = randomUUID(), time = Date.now();
  const prefs = { region: "NG", services: { NG: [8] } };
  const item = { id: 42, title: "Film", mediaType: "movie", addedAt: time };
  sqlite.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)").run(uid, "test@example.org", "Test", time,
    "stored-password-hash", "stored-recovery-hash", "avatar", JSON.stringify(prefs), null);
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("session-digest", uid, time + 60000);
  sqlite.prepare("INSERT INTO watchlist VALUES(?,?,?,?,?,?)").run(uid, "movie", 42, "watched", time, JSON.stringify(item));
  sqlite.prepare("INSERT INTO oauth_requests VALUES(?,?,?,?)").run("state", "twitter", null, time + 1000);

  await assert.rejects(importSqlite(db,file), { code: "23502" });
  assert.equal((await db.query("SELECT uid FROM users")).rowCount,0);
  assert.equal((await db.query("SELECT name FROM data_migrations")).rowCount,0);
  sqlite.exec("UPDATE oauth_requests SET verifier='verifier'");
  assert.deepEqual(await importSqlite(db,file),{ users:1,sessions:1,watchlist:1,oauth_requests:1 });
  const { rows: [saved] } = await db.query("SELECT * FROM users");
  assert.equal(saved.uid,uid);
  assert.equal(saved.password_hash,"stored-password-hash");
  assert.deepEqual(saved.preferences,prefs);
  assert.deepEqual((await db.query("SELECT item FROM watchlist")).rows[0].item,item);
  assert.equal((await db.query("SELECT uid FROM sessions")).rows[0].uid,uid);
  assert.equal((await db.query("SELECT verifier FROM oauth_requests")).rows[0].verifier,"verifier");
  assert.deepEqual(await importSqlite(db,file),{ alreadyImported:true });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n,1);
});
