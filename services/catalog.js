import { ApiError, check } from "../http.js";
const routes = [
  /^movie\/popular$/,
  /^trending\/tv\/day$/,
  /^(search|discover)\/(movie|tv)$/,
  /^genre\/(movie|tv)\/list$/,
  /^watch\/providers\/(regions|movie|tv)$/,
  /^(movie|tv)\/[1-9]\d*(\/(reviews|recommendations|watch\/providers))?$/,
];

const parameters = new Set([
  "query", "page", "language", "append_to_response", "sort_by", "with_genres",
  "primary_release_year", "primary_release_date.gte", "primary_release_date.lte",
  "first_air_date.lte", "vote_count.gte", "with_runtime.gte", "with_runtime.lte",
  "watch_region", "with_watch_providers", "with_watch_monetization_types",
]);

export function createCatalog(token, fetchCatalog = fetch) {
  return async (path, params, signal) => {
    check(routes.some(route => route.test(path)), "Unknown endpoint.", 404);
    const url = new URL(path, "https://api.themoviedb.org/3/");
    for (const [key, value] of new URLSearchParams(params)) {
      check(parameters.has(key) && (key !== "append_to_response" || value === "videos"), "Unsupported catalog parameter.");
      url.searchParams.set(key, value);
    }
    check(token, "TMDB_READ_TOKEN is missing.", 503);
    try {
      const response = await fetchCatalog(url, {
        headers: { Authorization: `Bearer ${token}` }, redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ApiError([400,404,422,429].includes(response.status) ? response.status : 502,
          "TMDB could not fulfill the catalog request.");
      }
      return await response.json();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(error.name === "TimeoutError" ? 504 : 502, "TMDB is unavailable.");
    }
  };
}
