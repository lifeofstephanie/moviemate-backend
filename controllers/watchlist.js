import { check } from "../http.js";
import { lists, saveItem } from "../models/watchlist.js";

export const list = ({ db, uid }) => lists(db, uid);

export async function put({ db, uid, match, body }) {
  const [, type, id] = match;
  check(body.item?.mediaType === type && body.item?.id === Number(id), "Title must match the URL.");
  await saveItem(db, uid, body.category, body.item);
  return { saved: true };
}

export async function remove({ db, uid, match }) {
  await db.query("DELETE FROM watchlist WHERE uid=$1 AND media_type=$2 AND id=$3", [uid, match[1], match[2]]);
  return { removed: true };
}
