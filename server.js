import { createApi } from "./app.js";
import { openDatabase } from "./models/database.js";

const db = await openDatabase();
const api = createApi({ token: process.env.TMDB_READ_TOKEN, db });
api.once("close", () => db.end());
const host = process.env.RENDER === "true" ? "0.0.0.0" : "127.0.0.1";
api.listen(Number(process.env.PORT || 4000), host, () => {
  console.log(`MovieMate API listening on http://${host}:${api.address().port}`);
});
process.on("SIGTERM", () => api.close());
process.on("SIGINT", () => api.close());
