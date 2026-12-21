import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApi } from "./app.js";
import { testDatabase } from "./test-support/database.js";
import { configureProviders } from "./controllers/social.js";

const password = "MovieMate1!";
const item = { mediaType: "movie", id: 11, title: "A movie", date: "2020-01-02", genre_ids: [7],
  overview: "", poster_path: null, vote_average: 8 };

async function start(t, options) {
  const db = options.db || (await testDatabase(t)).db;
  const api = createApi({ ...options, db });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const close = () => new Promise(resolve => api.listening ? api.close(resolve) : resolve());
  t.after(close);
  const base = "http://127.0.0.1:" + api.address().port + "/api/";
  async function request(path, method = "GET", body, cookie, headers) {
    const response = await fetch(base + path, {
      method, redirect: "manual", headers: { "content-type": "application/json", "x-moviemate": "1",
        ...(cookie ? { cookie } : {}), ...headers }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
    return { status: response.status, data: await response.json().catch(() => null), headers: response.headers,
      cookie: response.headers.getSetCookie()[0]?.split(";")[0] };
  }
  return { request, close };
}

test("accounts isolate data, keep sessions across restarts and rotate one-time recovery codes", async t => {
  const { db, reconnect } = await testDatabase(t);
  const first = await start(t, { db });
  const call = first.request;
  const email = "test@example.org";
  const a = await call("auth/signup","POST",{ email, password, name: "Test" });
  const b = await call("auth/signup","POST",{ email: "other@example.org", password, remember: false });
  assert.equal(a.status,201);
  assert.equal(b.status,201);
  assert.match(a.headers.get("set-cookie"), /HttpOnly/);
  assert.match(a.headers.get("set-cookie"), /Max-Age=/);
  assert.doesNotMatch(b.headers.get("set-cookie"), /Max-Age=/);
  assert.equal((await call("auth/signup","POST",{ email: email.toUpperCase(), password })).status,409);
  assert.equal((await call("auth/login","POST",{ email,password:"wrong" })).status,401);
  assert.equal((await call("auth/login","POST",{ email,password })).data.user.uid,a.data.user.uid);
  assert.equal((await call("auth/signup","POST",{ email:"a@b.co",password:"weak" })).status,400);
  assert.equal((await call("preferences","PATCH",{ region:"US" },a.cookie,{"x-moviemate":""})).status,403);
  assert.equal((await call("watchlist")).status,401);
  assert.equal((await call("watchlist/movie/11","PUT",{ category:"watched",item },a.cookie,{"x-account-id":b.data.user.uid})).status,409);
  const write = (category,it=item) => call("watchlist/"+it.mediaType+"/"+it.id,"PUT",{ category,item:it },a.cookie);
  assert.equal((await write("watching")).status,200);
  assert.equal((await write("watched")).status,200);
  assert.equal((await write("toWatch",{...item,mediaType:"tv"})).status,200);
  assert.equal((await write("unknown")).status,400);
  const legacy = { lists: { watching:[item],watched:[{...item,id:22,addedAt:17}] }, preferences:{region:"NG",services:{NG:[8]}} };
  for (let i=0;i<2;i++) assert.equal((await call("profile/import","POST",legacy,a.cookie)).status,200);
  const saved = (await call("watchlist","GET",null,a.cookie)).data;
  assert.equal(saved.watching.length,0);
  assert.equal(saved.watched.length,2);
  assert.equal(saved.watched.find(i=>i.id===22).addedAt,17);
  assert.equal(saved.toWatch[0].mediaType,"tv");
  assert.deepEqual((await call("watchlist","GET",null,b.cookie)).data.watched,[]);
  const change = body => call("preferences","PATCH",body,a.cookie);
  await change({region:"US"});
  await Promise.all([8,9].map(providerId=>change({region:"US",providerId,selected:true})));
  assert.deepEqual((await call("preferences","GET",null,a.cookie)).data,{region:"US",services:{NG:[8],US:[8,9]}});
  assert.equal((await call("preferences","GET",null,b.cookie)).data,null);
  const image = "data:image/png;base64,aGVsbG8=";
  assert.equal((await call("profile","PATCH",{image},a.cookie)).data.user.profileImage,image);
  assert.equal((await call("profile","GET",null,b.cookie)).data.user.profileImage,null);
  assert.equal((await call("profile","PATCH",{image:"bad"},a.cookie)).status,400);
  assert.equal((await call("profile/import","POST",{lists:{toWatch:[{...item,id:40},{id:0}]}},a.cookie)).status,400);
  assert.equal((await call("watchlist","GET",null,a.cookie)).data.toWatch.length,1);
  assert.equal((await call("watchlist/tv/11","DELETE",{},a.cookie)).status,200);
  const { rows: [stored] } = await db.query("SELECT password_hash,recovery_hash FROM users WHERE email=$1", [email]);
  assert.equal(typeof stored.password_hash, "string");
  assert.equal(typeof stored.recovery_hash, "string");
  assert.notEqual(stored.password_hash,password);
  assert.notEqual(stored.recovery_hash,a.data.recoveryCode);
  await first.close();
  const {request: restarted} = await start(t,{db:await reconnect()});
  assert.equal((await restarted("auth/session","GET",null,a.cookie)).data.user.profileImage,image);
  assert.equal((await restarted("watchlist","GET",null,a.cookie)).data.watched.length,2);
  const reset = {email,code:a.data.recoveryCode,password:"AnotherMovie2!"};
  const restored = await restarted("auth/reset","POST",reset);
  assert.equal(restored.status,200);
  assert.notEqual(restored.data.recoveryCode,reset.code);
  assert.equal((await restarted("auth/reset","POST",reset)).status,400);
  assert.equal((await restarted("watchlist","GET",null,a.cookie)).status,401);
  assert.equal((await restarted("auth/login","POST",{email,password})).status,401);
  const login = await restarted("auth/login","POST",{email,password:reset.password});
  assert.equal(login.status,200);
  await restarted("auth/logout","POST",{},login.cookie);
  assert.equal((await restarted("auth/session","GET",null,login.cookie)).data.user,null);
});

test("recommendations use saved genres, exclude all saved titles and apply regional and runtime filters", async t => {
  const calls = [];
  const { request } = await start(t,{token:"test", fetchCatalog(url) {
    calls.push(url);
    if (url.pathname.includes("genre/")) return Response.json({genres:[{id:7,name:"Comedy"}]});
    return Response.json({results:[{id:11,genre_ids:[7]}, {id:12,genre_ids:[]}, {id:13,genre_ids:[7]}]});
  }});
  const {cookie} = await request("auth/signup","POST",{email:"taste@example.org",password});
  assert.equal((await request("recommendations","GET",null,cookie)).data.hasSignal,false);
  assert.equal(calls.length,0);
  await request("watchlist/movie/11","PUT",{category:"watched",item},cookie);
  await request("preferences","PATCH",{region:"NG",providerId:8,selected:true},cookie);
  const result = await request("recommendations?onMyServices=true&maxRuntime=90&limit=1","GET",null,cookie);
  assert.deepEqual(result.data.topGenreNames,["Comedy"]);
  assert.equal(result.data.recommendations.length,1);
  assert.equal(result.data.recommendations[0].id,13);
  assert.equal(result.data.recommendations[0].matchedGenre,"Comedy");
  const filters = calls.find(url=>url.pathname.includes("discover/")).searchParams;
  assert.equal(filters.get("watch_region"),"NG");
  assert.equal(filters.get("with_runtime.lte"),"90");
  assert.equal(filters.get("with_watch_providers"),"8");
});

test("social login exposes configured providers and binds callbacks to the initiating browser", async t => {
  const providers = configureProviders({APP_ORIGIN:"http://localhost:3000",TWITTER_CLIENT_ID:"id",TWITTER_CLIENT_SECRET:"secret"});
  const { request } = await start(t,{providers});
  assert.deepEqual((await request("auth/providers")).data,["twitter"]);
  assert.equal((await request("auth/social/facebook","POST")).status,503);
  const startLogin = await request("auth/social/twitter","POST");
  const url = new URL(startLogin.data.url);
  assert.equal(url.searchParams.get("code_challenge_method"),"S256");
  const callback = await request("auth/social/twitter/callback?state=incorrect&code=unused","GET",null,startLogin.cookie);
  assert.equal(callback.headers.get("location"),"/signin?social=failed");
});

test("Facebook and X callbacks create isolated accounts and reject a replay", async t => {
  const providers = configureProviders({APP_ORIGIN:"http://localhost:3000",
    FACEBOOK_CLIENT_ID:"fb-id",FACEBOOK_CLIENT_SECRET:"fb-secret",
    TWITTER_CLIENT_ID:"x-id",TWITTER_CLIENT_SECRET:"x-secret"});
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis,"fetch",async (url,options) => {
    const address = new URL(url);
    if (address.hostname === "127.0.0.1") return nativeFetch(url,options);
    if (address.pathname.endsWith("/token") || address.pathname.endsWith("/access_token")) {
      return Response.json({access_token:"sample-token",token_type:"bearer",expires_in:3600});
    }
    const person = {id:"12345",name:"Demo"};
    return Response.json(address.hostname === "api.x.com" ? {data:person} : person);
  });
  const {request} = await start(t,{providers});
  const identities = new Set();
  for (const provider of ["facebook","twitter"]) {
    const begin = await request("auth/social/"+provider,"POST");
    const state = new URL(begin.data.url).searchParams.get("state");
    const path = "auth/social/"+provider+"/callback?state="+state+"&code=test";
    const finish = await request(path,"GET",null,begin.cookie);
    assert.equal(finish.headers.get("location"),"/");
    const session = await request("auth/session","GET",null,finish.cookie);
    assert.equal(session.data.user.displayName,"Demo");
    identities.add(session.data.user.uid);
    assert.equal((await request(path,"GET",null,begin.cookie)).headers.get("location"),"/signin?social=failed");
  }
  assert.equal(identities.size,2);
});
