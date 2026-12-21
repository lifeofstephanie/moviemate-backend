// Vercel function entry. vercel.json routes every request here; req.url keeps the original /api/... path.
import { createHandler } from "../app.js";
import { send } from "../http.js";
import { openDatabase } from "../models/database.js";

let ready;

// Open the pool and apply the schema once per instance. A failed start is retried on the next request.
function load() {
  ready ??= openDatabase(process.env.DATABASE_URL, { max: 3, idleTimeoutMillis: 5000 })
    .then(db => createHandler({ token: process.env.TMDB_READ_TOKEN, db, trustProxy: true }))
    .catch(error => {
      ready = undefined;
      throw error;
    });
  return ready;
}

export default async function handler(req, res) {
  let handle;
  try {
    handle = await load();
  } catch (error) {
    console.error("MovieMate startup failed:", error.code || error.name);
    return send(res, 503, { error: "MovieMate is unavailable. Try again shortly." });
  }
  return handle(req, res);
}
