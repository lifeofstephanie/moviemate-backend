import * as oauth from "oauth4webapi";
import { randomUUID } from "node:crypto";
import { check } from "../http.js";
import { cookie, digest, setCookie, createSession, publishSession } from "../services/session.js";
import { transaction } from "../models/database.js";

export function configureProviders(env) {
  const providers = {};
  if (!env.APP_ORIGIN) return providers;
  const facebookVersion = env.FACEBOOK_GRAPH_VERSION || "v23.0";
  const settings = {
    facebook: {
      issuer: "https://www.facebook.com", authorization: `https://www.facebook.com/${facebookVersion}/dialog/oauth`,
      token_endpoint: `https://graph.facebook.com/${facebookVersion}/oauth/access_token`,
      profile: `https://graph.facebook.com/${facebookVersion}/me?fields=id,name`, scope: "public_profile",
    },
    twitter: {
      issuer: "https://x.com", authorization: "https://x.com/i/oauth2/authorize",
      token_endpoint: "https://api.x.com/2/oauth2/token", profile: "https://api.x.com/2/users/me",
      scope: "tweet.read users.read",
    },
  };
  for (const [name, provider] of Object.entries(settings)) {
    const prefix = name.toUpperCase();
    const id = env[prefix + "_CLIENT_ID"], secret = env[prefix + "_CLIENT_SECRET"];
    if (id && secret) providers[name] = {
      ...provider, client: { client_id: id }, secret,
      callback: new URL("/api/auth/social/" + name + "/callback", env.APP_ORIGIN).href,
    };
  }
  return providers;
}

export const available = ({ providers }) => Object.keys(providers);

export async function begin({ db, match, providers, res }) {
  const name = match[1], p = providers[name];
  check(p, "This sign-in provider is unavailable.", 503);
  const state = oauth.generateRandomState();
  const verifier = oauth.generateRandomCodeVerifier();
  const url = new URL(p.authorization);
  url.search = new URLSearchParams({ state, client_id: p.client.client_id, redirect_uri: p.callback,
    scope: p.scope, response_type: "code" });
  if (name === "twitter") {
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", await oauth.calculatePKCECodeChallenge(verifier));
  }
  await db.query("DELETE FROM oauth_requests WHERE expires<=$1", [Date.now()]);
  await db.query("INSERT INTO oauth_requests(state,provider,verifier,expires) VALUES($1,$2,$3,$4)", [digest(state), name, verifier, Date.now()+600000]);
  setCookie(res, "mm_oauth", state, 600);
  return { url: url.href };
}

export async function callback(ctx) {
  const { db, req, res, params, match, providers } = ctx;
  try {
    const name = match[1], p = providers[name];
    const state = cookie(req, "mm_oauth");
    check(p && state && params.get("state") === state, "Invalid sign-in request.");
    const { rows: [request] } = await db.query("DELETE FROM oauth_requests WHERE state=$1 AND provider=$2 AND expires>$3 RETURNING verifier",
      [digest(state), name, Date.now()]);
    check(request, "Sign-in has expired.");
    const authParams = oauth.validateAuthResponse(p, p.client, params, state);
    const clientAuth = name === "facebook" ? oauth.ClientSecretPost(p.secret) : oauth.ClientSecretBasic(p.secret);
    const grant = await oauth.authorizationCodeGrantRequest(p, p.client, clientAuth, authParams, p.callback,
      name === "twitter" ? request.verifier : oauth.nopkce, { signal: AbortSignal.timeout(10000) });
    const token = await oauth.processAuthorizationCodeResponse(p, p.client, grant);
    const response = await fetch(p.profile, { headers: { Authorization: "Bearer " + token.access_token },
      redirect: "error", signal: AbortSignal.timeout(10000) });
    check(response.ok, "Provider profile unavailable.");
    const json = await response.json();
    const identity = name === "twitter" ? json.data : json;
    check(typeof identity?.id === "string" && identity.id && typeof identity.name === "string", "Invalid profile.");
    const session = await transaction(db, async client => {
      const key = name + ":" + identity.id;
      await client.query(`INSERT INTO users(uid,social_identity,display_name,created_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(social_identity) DO NOTHING`, [randomUUID(), key, identity.name, Date.now()]);
      const { rows } = await client.query("SELECT uid FROM users WHERE social_identity=$1", [key]);
      return createSession(client, req, rows[0].uid, true);
    });
    publishSession(res, session);
    res.setHeader("Location", "/");
  } catch {
    res.setHeader("Location", "/signin?social=failed");
  }
  setCookie(res, "mm_oauth", "", 0);
  res.writeHead(303);
  res.end();
}
