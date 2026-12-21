import { createServer } from "node:http";
import { ApiError, check, readBody, send } from "./http.js";
import { createCatalog } from "./services/catalog.js";
import { getUserId } from "./services/session.js";
import { configureProviders } from "./controllers/social.js";
import { routes } from "./routes.js";

export function createApi({ token, fetchCatalog, db, providers = configureProviders(process.env) } = {}) {
  const tmdb = createCatalog(token, fetchCatalog);
  const attempts = new Map();
  const server = createServer(async (req, res) => {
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
        if (route.throttle) {
          const now = Date.now();
          const key = req.socket.remoteAddress;
          for (const [ip, window] of attempts) if (window.end <= now) attempts.delete(ip);
          const window = attempts.get(key) || { count: 0, end: now + 60000 };
          attempts.set(key, window);
          check(++window.count <= 30, "Too many attempts. Try again in a minute.", 429);
        }
        ctx.body = await readBody(req, route.limit || 65536);
        if (route.private) check(await getUserId(ctx) === ctx.uid, "Session expired.", 401);
      }
      const result = await handler(ctx);
      if (!res.writableEnded && !res.destroyed) send(res, path === "auth/signup" ? 201 : 200, result);
    } catch (error) {
      if (!(error instanceof ApiError)) console.error("MovieMate request failed:", error.name);
      if (!res.destroyed && !res.writableEnded) send(res, error.status || 500, { error: error instanceof ApiError ? error.message : "Request failed." });
    }
  });
  return server;
}
