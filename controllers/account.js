import { check } from "../http.js";
import { categories, saveItem, validId } from "../models/watchlist.js";
import { transaction } from "../models/database.js";
import { profile } from "./auth.js";

function image(value) {
  check(value === null || (typeof value === "string" && value.length <= 7 * 1024 * 1024 &&
    /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+=*$/.test(value)), "Choose a PNG, JPEG, GIF, WebP or AVIF image up to 5 MB.");
  return value;
}
export async function updateProfile({ db, uid, body }) {
  await db.query("UPDATE users SET profile_image=$1 WHERE uid=$2", [image(body.image), uid]);
  return { user: await profile(db, uid) };
}

export async function preferences({ db, uid }) {
  const { rows } = await db.query("SELECT preferences FROM users WHERE uid=$1", [uid]);
  return rows[0].preferences;
}

function validRegion(region) {
  return typeof region === "string" && /^[A-Z]{2}$/.test(region);
}
function validatePreferences(value) {
  check(validRegion(value?.region) && value.services && typeof value.services === "object" &&
    !Array.isArray(value.services) && Object.entries(value.services).every(([region, ids]) =>
      validRegion(region) && Array.isArray(ids) && ids.length <= 2000 && ids.every(validId)), "Invalid streaming preferences.");
  return JSON.stringify({ region: value.region, services: value.services });
}
export async function updatePreferences(ctx) {
  const { db, uid, body } = ctx;
  check(validRegion(body.region), "Invalid streaming region.");
  return transaction(db, async client => {
    const { rows } = await client.query("SELECT preferences FROM users WHERE uid=$1 FOR UPDATE", [uid]);
    const current = rows[0].preferences || { region: body.region, services: {} };
    if (body.providerId === undefined) current.region = body.region;
    else {
      check(validId(body.providerId) && typeof body.selected === "boolean", "Invalid provider selection.");
      const providers = new Set(current.services[body.region]);
      if (body.selected) providers.add(body.providerId);
      else providers.delete(body.providerId);
      current.services[body.region] = [...providers].sort((a,b) => a-b);
    }
    await client.query("UPDATE users SET preferences=$1 WHERE uid=$2", [validatePreferences(current), uid]);
    return current;
  });
}

export async function importBrowserData(ctx) {
  const { db, uid, body } = ctx;
  await transaction(db, async client => {
    for (const category of categories) {
      const items = body.lists?.[category] ?? [];
      check(Array.isArray(items), "Invalid saved watchlist.");
      for (const item of items) await saveItem(client, uid, category, item, true);
    }
    if (body.image) await client.query("UPDATE users SET profile_image=COALESCE(profile_image,$1) WHERE uid=$2", [image(body.image), uid]);
    if (body.preferences) await client.query("UPDATE users SET preferences=COALESCE(preferences,$1) WHERE uid=$2", [validatePreferences(body.preferences), uid]);
  });
  return { user: await profile(db, uid) };
}
