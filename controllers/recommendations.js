import { check } from "../http.js";
import { lists } from "../models/watchlist.js";
import { preferences } from "./account.js";

const top = counts => Object.keys(counts).sort((a,b) => counts[b] - counts[a]);

export async function recommendations(ctx) {
  const { db, uid, params, tmdb, signal } = ctx;
  const limit = Number(params.get("limit") ?? 40);
  const runtime = Number(params.get("maxRuntime") ?? 0);
  check(Number.isInteger(limit) && limit > 0 && limit <= 100 && Number.isInteger(runtime) &&
    runtime >= 0 && runtime <= 1440, "Invalid recommendation options.");
  const today = params.get("today") || new Date().toISOString().slice(0,10);
  check(/^\d{4}-\d{2}-\d{2}$/.test(today), "Invalid date.");
  const library = await lists(db, uid);
  const weights = { movie: {}, tv: {} };
  const combined = {};
  const saved = new Set();
  for (const [category, items] of Object.entries(library)) {
    const weight = { watched: 2, watching: 1, toWatch: 0 }[category];
    for (const item of items) {
      saved.add(item.mediaType + "-" + item.id);
      if (!weight) continue;
      const counts = weights[item.mediaType];
      for (const id of item.genre_ids) {
        counts[id] = (counts[id] || 0) + weight;
        combined[id] = (combined[id] || 0) + weight;
      }
    }
  }
  const prefs = await preferences(ctx);
  const providers = prefs?.services[prefs.region] || [];
  const usingServices = params.get("onMyServices") === "true" && providers.length > 0;
  const types = Object.keys(weights).filter(type => top(weights[type]).length);
  const pool = [];
  const names = {};
  await Promise.all(types.map(async type => {
    const counts = weights[type];
    const filters = { sort_by: "popularity.desc", "vote_count.gte": 100, with_genres: top(counts).slice(0,3).join("|") };
    if (runtime || usingServices) filters[type === "tv" ? "first_air_date.lte" : "primary_release_date.lte"] = today;
    if (runtime) Object.assign(filters, { "with_runtime.gte": 1, "with_runtime.lte": runtime });
    if (usingServices) Object.assign(filters, { watch_region: prefs.region, with_watch_providers: providers.join("|"), with_watch_monetization_types: "flatrate" });
    const [candidates, genres] = await Promise.all([
      tmdb("discover/" + type, filters, signal), tmdb("genre/" + type + "/list", {}, signal)
    ]);
    const labels = Object.fromEntries(genres.genres.map(g => [g.id,g.name]));
    Object.assign(names, labels);
    const total = Object.values(counts).reduce((a,b) => a+b, 0);
    for (const item of candidates.results) {
      if (saved.has(type + "-" + item.id)) continue;
      const ids = item.genre_ids || [];
      const affinity = ids.reduce((sum,id) => sum + (counts[id] || 0), 0);
      const strongest = ids.filter(id => counts[id]).sort((a,b) => counts[b]-counts[a])[0];
      pool.push({ item: { ...item, mediaType: type, matchedGenre: labels[strongest] },
        score: 10 * affinity / total + (item.vote_average || 0) / 10 });
    }
  }));
  pool.sort((a,b) => b.score-a.score || a.item.mediaType.localeCompare(b.item.mediaType) || a.item.id-b.item.id);
  return { recommendations: pool.slice(0,limit).map(entry => entry.item), topGenreNames: top(combined).slice(0,4).map(id => names[id]).filter(Boolean),
    hasSignal: Boolean(types.length), hasServices: Boolean(providers.length), usingServices };
}
