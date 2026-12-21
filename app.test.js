import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApi } from "./app.js";

import { testDatabase } from "./test-support/database.js";

async function start(t, config) {
  const api = createApi({ ...config, db: config.db || (await testDatabase(t)).db });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => new Promise((resolve) => api.close(resolve)));
  return `http://127.0.0.1:${api.address().port}/api`;
}

test("catalog forwards the app's routes, filters and server credential", async (t) => {
  const calls = [];
  const base = await start(t, { token: "test-token", fetchCatalog(url, options) {
    calls.push({ url, options });
    return Response.json({ results: [{ id: 17 }] });
  } });
  for (const path of [
    "movie/popular?language=en-US", "trending/tv/day", "search/movie?query=A%26B&page=2",
    "discover/tv?first_air_date.lte=2026-01-01&with_watch_providers=1%7C2",
    "genre/movie/list", "watch/providers/regions", "watch/providers/tv",
    "movie/17?append_to_response=videos", "movie/17/watch/providers",
    "tv/17/reviews?page=2", "tv/17/recommendations",
  ]) {
    const response = await fetch(`${base}/catalog/${path}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { results: [{ id: 17 }] });
    const { url, options } = calls.at(-1);
    assert.equal(url.href, `https://api.themoviedb.org/3/${path}`);
    assert.equal(options.headers.Authorization, "Bearer test-token");
  }
});

test("health works without credentials and invalid requests never reach TMDB", async (t) => {
  const base = await start(t, {});
  for (const [route, method, status] of [
    ["health", "GET", 200], ["catalog/movie/popular", "GET", 503],
    ["catalog/account", "GET", 404], ["catalog/movie/17?api_key=test", "GET", 400],
    ["catalog/movie/17?append_to_response=account_states", "GET", 400],
    ["catalog/movie/popular", "POST", 405],
  ]) {
    assert.equal((await fetch(`${base}/${route}`, { method })).status, status);
  }
});

test("catalog reports missing titles and upstream failures", async (t) => {
  const base = await start(t, { token: "test", fetchCatalog(url) {
    if (url.pathname.endsWith("/1")) return new Response(null, { status: 404 });
    throw new Error("Connection failed");
  } });
  assert.equal((await fetch(`${base}/catalog/movie/1`)).status, 404);
  assert.equal((await fetch(`${base}/catalog/movie/2`)).status, 502);
});

const attempt = (base, headers = {}) => fetch(`${base}/auth/login`, { method: "POST",
  headers: { "content-type": "application/json", "x-moviemate": "1", ...headers }, body: "{}" });

test("auth attempts share one limit per client across server instances", async (t) => {
  const { db } = await testDatabase(t);
  const first = await start(t, { db }), second = await start(t, { db });
  for (let i = 0; i < 30; i++) assert.equal((await attempt(i % 2 ? first : second)).status, 400);
  assert.equal((await attempt(first)).status, 429);
  // Without a trusted proxy, a forged X-Forwarded-For does not escape the limit.
  assert.equal((await attempt(second, { "x-forwarded-for": "203.0.113.9" })).status, 429);
});

test("behind a trusted proxy each forwarded client has its own limit", async (t) => {
  const base = await start(t, { trustProxy: true });
  for (let i = 0; i < 30; i++) assert.equal((await attempt(base, { "x-forwarded-for": "203.0.113.1" })).status, 400);
  assert.equal((await attempt(base, { "x-forwarded-for": "203.0.113.1, 10.0.0.1" })).status, 429);
  assert.equal((await attempt(base, { "x-forwarded-for": "203.0.113.2" })).status, 400);
});
