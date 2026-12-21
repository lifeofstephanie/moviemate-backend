export async function health({ db }) {
  await db.query("SELECT 1");
  return { status: "ok" };
}
export const catalog = ({ tmdb, match, params, signal }) => tmdb(match[1], params, signal);
