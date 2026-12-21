import { createHash, randomBytes } from "node:crypto";

export const digest = (value) => createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export const cookie = (req, name) =>
  (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(name + "="))?.slice(name.length + 1) || "";

export function setCookie(res, name, value, age) {
  const flags = ["Path=/api", "HttpOnly", "SameSite=Lax"];
  if (age !== undefined) flags.push("Max-Age=" + age);
  // Vercel serves every deployment over HTTPS.
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) flags.push("Secure");
  res.appendHeader("Set-Cookie", [name + "=" + value, ...flags].join("; "));
}

export async function getUserId({ db, req }) {
  const token = cookie(req, "mm_session");
  if (!token) return undefined;
  const { rows } = await db.query("SELECT uid FROM sessions WHERE digest=$1 AND expires>$2", [digest(token), Date.now()]);
  return rows[0]?.uid;
}

export async function signOut({ db, req, res }) {
  await db.query("DELETE FROM sessions WHERE digest=$1", [digest(cookie(req, "mm_session"))]);
  setCookie(res, "mm_session", "", 0);
}

// Call inside the account transaction. Publish the cookie only after commit.
export async function createSession(client, req, uid, remember) {
  const token = secret();
  const age = (remember ? 30 : 1) * 86400;
  await client.query("DELETE FROM sessions WHERE expires<=$1 OR digest=$2", [Date.now(), digest(cookie(req, "mm_session"))]);
  await client.query("INSERT INTO sessions(digest,uid,expires) VALUES ($1,$2,$3)", [digest(token), uid, Date.now() + age * 1000]);
  return { token, maxAge: remember ? age : undefined };
}

export function publishSession(res, session) {
  setCookie(res, "mm_session", session.token, session.maxAge);
}
