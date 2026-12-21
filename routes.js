import * as auth from "./controllers/auth.js";
import * as account from "./controllers/account.js";
import * as library from "./controllers/watchlist.js";
import * as social from "./controllers/social.js";
import { recommendations } from "./controllers/recommendations.js";
import { catalog, health } from "./controllers/catalog.js";

// Patterns are relative to /api. Private routes resolve the owner from the session cookie.
export const routes = [
  { path: /^health$/, GET: health },
  { path: /^catalog\/(.+)$/, GET: catalog },
  { path: /^auth\/session$/, GET: auth.session },
  { path: /^auth\/signup$/, POST: auth.signup, throttle: true },
  { path: /^auth\/login$/, POST: auth.login, throttle: true },
  { path: /^auth\/logout$/, POST: auth.logout },
  { path: /^auth\/reset$/, POST: auth.reset, throttle: true },
  { path: /^auth\/providers$/, GET: social.available },
  { path: /^auth\/social\/(twitter|facebook)$/, POST: social.begin, throttle: true },
  { path: /^auth\/social\/(twitter|facebook)\/callback$/, GET: social.callback },
  { path: /^profile$/, GET: auth.session, PATCH: account.updateProfile, private: true, limit: 7.1 * 1024 ** 2 },
  { path: /^profile\/import$/, POST: account.importBrowserData, private: true, limit: 12 * 1024 ** 2 },
  { path: /^watchlist$/, GET: library.list, private: true },
  { path: /^watchlist\/(movie|tv)\/([1-9]\d*)$/, PUT: library.put, DELETE: library.remove, private: true },
  { path: /^preferences$/, GET: account.preferences, PATCH: account.updatePreferences, private: true },
  { path: /^recommendations$/, GET: recommendations, private: true },
];
