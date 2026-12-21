import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { check } from "../http.js";
import { digest, secret, createSession, publishSession, signOut } from "../services/session.js";
import { transaction } from "../models/database.js";

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const deriveKey = (password, salt) => derive(password, salt, 64, options);
const normalizeEmail = (body) => String(body.email ?? "").trim().toLowerCase();

function validatePassword(value) {
  check(typeof value === "string" && value.length >= 8 && value.length <= 256 &&
    /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && /[^\w\s]|_/.test(value),
    "Use 8–256 characters including uppercase, lowercase, a number and a symbol.");
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await deriveKey(password, salt)).toString("hex");
}

export async function profile(db, uid) {
  const { rows } = await db.query(`SELECT uid,email,display_name AS "displayName",created_at AS "createdAt",
    profile_image AS "profileImage" FROM users WHERE uid=$1`, [uid]);
  return { ...rows[0], createdAt: Number(rows[0].createdAt) };
}

export async function session({ db, uid }) {
  return { user: uid ? await profile(db, uid) : null };
}

export async function signup(ctx) {
  const { db, body } = ctx;
  const email = normalizeEmail(body);
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, "Enter a valid email.");
  validatePassword(body.password);
  const name = (typeof body.name === "string" && body.name.trim()) || email.split("@")[0];
  check(name.length <= 200, "Choose a shorter display name.");
  const passwordHash = await hashPassword(body.password);
  const uid = randomUUID();
  const recoveryCode = secret();
  const session = await transaction(db, async client => {
    const result = await client.query(
      `INSERT INTO users(uid,email,display_name,created_at,password_hash,recovery_hash)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (lower(email)) DO NOTHING`,
      [uid, email, name, Date.now(), passwordHash, digest(recoveryCode)]);
    check(result.rowCount, "That email already has an account.", 409);
    return createSession(client, ctx.req, uid, body.remember !== false);
  });
  publishSession(ctx.res, session);
  return { user: await profile(db, uid), recoveryCode };
}

export async function login(ctx) {
  const { db, body } = ctx;
  check(typeof body.password === "string" && body.password.length <= 256, "Enter your password.");
  const { rows: [account] } = await db.query("SELECT uid,password_hash FROM users WHERE lower(email)=$1", [normalizeEmail(body)]);
  const [salt, hash] = (account?.password_hash || "unused:" + "00".repeat(64)).split(":");
  const derived = await deriveKey(body.password, salt);
  check(timingSafeEqual(derived, Buffer.from(hash, "hex")) && account, "Email or password is incorrect.", 401);
  const session = await transaction(db, async client => {
    // Serialize issuing this session with a concurrent password reset.
    const stillValid = await client.query("SELECT uid FROM users WHERE uid=$1 AND password_hash=$2 FOR UPDATE",
      [account.uid, account.password_hash]);
    check(stillValid.rowCount, "Email or password is incorrect.", 401);
    return createSession(client, ctx.req, account.uid, body.remember !== false);
  });
  publishSession(ctx.res, session);
  return { user: await profile(db, account.uid) };
}

export async function logout(ctx) {
  await signOut(ctx);
  return { user: null };
}

export async function reset({ db, body }) {
  validatePassword(body.password);
  check(typeof body.code === "string" && body.code.length <= 100, "Enter your recovery code.");
  const oldCode = digest(body.code.trim());
  const email = normalizeEmail(body);
  const { rows: [account] } = await db.query("SELECT uid FROM users WHERE lower(email)=$1 AND recovery_hash=$2", [email, oldCode]);
  check(account, "Email or recovery code is incorrect.", 400);
  const hash = await hashPassword(body.password);
  const recoveryCode = secret();
  await transaction(db, async client => {
    const result = await client.query("UPDATE users SET password_hash=$1,recovery_hash=$2 WHERE uid=$3 AND recovery_hash=$4",
      [hash, digest(recoveryCode), account.uid, oldCode]);
    check(result.rowCount, "Recovery code already used.");
    await client.query("DELETE FROM sessions WHERE uid=$1", [account.uid]);
  });
  return { recoveryCode };
}
