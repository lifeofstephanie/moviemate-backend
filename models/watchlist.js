import { check } from "../http.js";

export const categories = ["toWatch", "watching", "watched"];
export const validId = id => Number.isSafeInteger(id) && id > 0;

export async function lists(db, uid) {
  const result = { toWatch: [], watching: [], watched: [] };
  const { rows } = await db.query("SELECT category,item FROM watchlist WHERE uid=$1 ORDER BY added_at DESC, insertion_order DESC", [uid]);
  for (const row of rows) {
    result[row.category].push(row.item);
  }
  return result;
}

export async function saveItem(db, uid, category, item, importing = false) {
  check(categories.includes(category), "Unknown watchlist category.");
  check(item && validId(item.id) && ["movie","tv"].includes(item.mediaType), "Invalid title identifier.");
  check(typeof item.title === "string" && item.title.trim().length && item.title.length <= 1024, "Invalid title.");
  check(Array.isArray(item.genre_ids) && item.genre_ids.length <= 100 && item.genre_ids.every(validId), "Invalid genres.");
  check(item.poster_path == null || (typeof item.poster_path === "string" && /^\/[\w.-]+$/.test(item.poster_path)), "Invalid poster.");
  check(item.vote_average == null || (Number.isFinite(item.vote_average) && item.vote_average >= 0 && item.vote_average <= 10), "Invalid rating.");
  check(typeof item.overview === "string" && item.overview.length <= 32000 && typeof item.date === "string" && item.date.length <= 10, "Invalid title details.");
  const addedAt = importing && validId(item.addedAt) ? item.addedAt : Date.now();
  const { id, mediaType, title, poster_path, vote_average, overview, date, genre_ids } = item;
  const json = JSON.stringify({ id, mediaType, title, poster_path, vote_average, overview, date, genre_ids, addedAt });
  const conflict = importing ? "DO NOTHING" : "DO UPDATE SET category=excluded.category,item=excluded.item,added_at=excluded.added_at";
  await db.query(`INSERT INTO watchlist(uid,media_type,id,category,added_at,item) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(uid,media_type,id) ${conflict}`, [uid, mediaType, id, category, addedAt, json]);
}
