import { createServer } from "node:http";
import { ApiError, check, readBody, send } from "./http.js";
import { createCatalog } from "./services/catalog.js";
import { digest, getUserId } from "./services/session.js";
import { configureProviders } from "./controllers/social.js";
import { routes } from "./routes.js";

// Behind a trusted proxy (Vercel), the socket belongs to the proxy, so the client address comes from
// X-Forwarded-For, which Vercel overwrites. Elsewhere the header is client-controlled and ignored.
function clientAddress(req, trustProxy) {
  const forwarded = trustProxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

// Counts live in the database so every server instance shares one limit per client.
async function tooManyAttempts(db, key, limit = 30, windowMs = 60000) {
  const now = Date.now();
  await db.query("DELETE FROM throttle WHERE window_end<=$1", [now]);
  const { rows } = await db.query(`INSERT INTO throttle(key,count,window_end) VALUES($1,1,$2)
    ON CONFLICT(key) DO UPDATE SET
      count=CASE WHEN throttle.window_end<=$3 THEN 1 ELSE throttle.count+1 END,
      window_end=CASE WHEN throttle.window_end<=$3 THEN $2 ELSE throttle.window_end END
    RETURNING count`, [digest(key), now + windowMs, now]);
  return rows[0].count > limit;
}

export function createApi(options) {
  return createServer(createHandler(options));
}

export function createHandler({ token, fetchCatalog, db, trustProxy = false, providers = configureProviders(process.env) } = {}) {
  const tmdb = createCatalog(token, fetchCatalog);
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      const [pathname, query] = req.url.split(/\?(.*)/s);
      const path = pathname.startsWith("/api/") ? pathname.slice(5) : "";
      const route = routes.find(entry => entry.path.test(path));
      check(route, "Unknown endpoint.", 404);
      const handler = route[req.method];
      if (typeof handler !== "function") {
        res.setHeader("Allow", Object.keys(route).filter(k => /^[A-Z]+$/.test(k)).join(", "));
        throw new ApiError(405, "Unsupported method.");
      }
      const ctx = { db, req, res, tmdb, providers, signal: abort.signal, params: new URLSearchParams(query),
        match: path.match(route.path), uid: await getUserId({ db, req }) };
      if (route.private) check(ctx.uid, "Please sign in.", 401);
      if (req.headers["x-account-id"]) check(req.headers["x-account-id"] === ctx.uid, "Your signed-in account changed. Refresh this page.", 409);
      if (req.method !== "GET") {
        check(req.headers["x-moviemate"] === "1", "A same-origin app request is required.", 403);
        if (route.throttle) check(!await tooManyAttempts(db, clientAddress(req, trustProxy)),
          "Too many attempts. Try again in a minute.", 429);
        ctx.body = await readBody(req, route.limit || 65536);
        if (route.private) check(await getUserId(ctx) === ctx.uid, "Session expired.", 401);
      }
      const result = await handler(ctx);
      if (!res.writableEnded && !res.destroyed) send(res, path === "auth/signup" ? 201 : 200, result);
    } catch (error) {
      if (!(error instanceof ApiError)) console.error("MovieMate request failed:", error.name);
      if (!res.destroyed && !res.writableEnded) send(res, error.status || 500, { error: error instanceof ApiError ? error.message : "Request failed." });
    }
  };
}
