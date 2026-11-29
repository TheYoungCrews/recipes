// node --test _system/tests/  (Node 20+). Mocked JWKS + GitHub; no network.
import test from "node:test"; import assert from "node:assert/strict";
import { verifyGoogleIdToken, whoFor, _resetCache } from "../../functions/_lib/auth.js";
import { applyCook, photoName, todayNY, parseCookPhoto } from "../../functions/_lib/recipe.js";
import { commitCook } from "../../functions/_lib/github.js";

const CID = "test-client.apps.googleusercontent.com";
const b64u = b => Buffer.from(b).toString("base64url");
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
const jwksFetch = async () => new Response(JSON.stringify({ keys: [{ ...pub, kid: "k1" }] }), { headers: { "cache-control": "max-age=100" } });
const NOW = 1_800_000_000;
async function tok(claims = {}, { key = kp.privateKey, kid = "k1", alg = "RS256" } = {}) {
  const h = b64u(JSON.stringify({ alg, kid, typ: "JWT" }));
  const p = b64u(JSON.stringify({ iss: "https://accounts.google.com", aud: CID, exp: NOW + 600, iat: NOW, email: "Cook@Example.com", email_verified: true, ...claims }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(h + "." + p));
  return `${h}.${p}.${b64u(sig)}`;
}
const v = (t, cid = CID) => { _resetCache(); return verifyGoogleIdToken(t, cid, { fetchFn: jwksFetch, now: NOW }); };

test("valid token", async () => assert.equal((await v(await tok())).email, "cook@example.com"));
test("wrong signature", async () => assert.rejects(v(await tok({}, { key: other.privateKey })), /signature/));
test("wrong aud", async () => assert.rejects(v(await tok({ aud: "x" })), /audience/));
test("wrong iss", async () => assert.rejects(v(await tok({ iss: "evil.com" })), /issuer/));
test("expired", async () => assert.rejects(v(await tok({ exp: NOW - 3600 })), /expired/));
test("unverified email", async () => assert.rejects(v(await tok({ email_verified: false })), /verified/));
test("unknown kid", async () => assert.rejects(v(await tok({}, { kid: "zz" })), /unknown key/));
test("alg none", async () => assert.rejects(v(await tok({}, { alg: "none" })), /alg/));
test("tampered payload", async () => { const [h, , s] = (await tok()).split("."); const p = b64u(JSON.stringify({ iss: "accounts.google.com", aud: CID, exp: NOW + 600, email: "x@y.z", email_verified: true })); await assert.rejects(v(`${h}.${p}.${s}`), /signature/); });
test("no client id", async () => assert.rejects(v(await tok(), ""), /configured/));
test("allowlist map", () => {
  const env = "a@x.com=crews, B@y.com=anna";
  assert.equal(whoFor("a@x.com", env), "crews"); assert.equal(whoFor("b@y.com", env), "anna"); assert.equal(whoFor("c@z.com", env), null); assert.equal(whoFor("a@x.com", ""), null);
});

const MD = `---
title: Test Soup
slug: test-soup
status: to-try
last_made:
rating:
cooks:
---
A soup.

## Original
- 1 thing

## Notes
- 2026-10-01 (crews): old note.
`;
test("applyCook: to-try -> made, note newest first, photo before first heading", () => {
  const o = applyCook(MD, { date: "2026-10-14", who: "anna", rating: 4.5, note: "Great\n with  lime", photo: "photos/test-soup-2026-10-14.jpg" });
  assert.match(o, /^status: made$/m); assert.match(o, /^rating: 4.5$/m); assert.match(o, /^last_made: 2026-10-14$/m); assert.match(o, /^cooks: 1$/m);
  assert.match(o, /## Notes\n- 2026-10-14 \(anna via site, 4.5\/5\): Great with lime\n- 2026-10-01/);
  assert.match(o, /A soup\.\n\n!\[Made 2026-10-14\]\(photos\/test-soup-2026-10-14.jpg\)\n\n## Original/);
});
test("applyCook: 5 stars -> favorite, cooks increments, new photo goes first, no rating keeps rating", () => {
  let o = applyCook(MD.replace("cooks:", "cooks: 2").replace("A soup.", "A soup.\n\n![x](photos/old.jpg)"), { date: "2026-10-14", who: "crews", rating: 5, note: "", photo: "photos/new.jpg" });
  assert.match(o, /^status: favorite$/m); assert.match(o, /^cooks: 3$/m); assert.match(o, /\(crews via site, 5\/5\): cooked it\./);
  assert.ok(o.indexOf("photos/new.jpg") < o.indexOf("photos/old.jpg"));
  o = applyCook(o, { date: "2026-10-15", who: "crews", rating: null, note: "again" });
  assert.match(o, /^rating: 5$/m); assert.match(o, /\(crews via site\): again/);
});
test("applyCook: adds Notes section and missing fields", () => {
  const o = applyCook("---\ntitle: X\nstatus: made\n---\nBody\n", { date: "2026-10-14", who: "crews", rating: 3, note: "ok" });
  assert.match(o, /^cooks: 1$/m); assert.match(o, /## Notes\n- 2026-10-14 \(crews via site, 3\/5\): ok/);
});
test("photoName dedupes", () => assert.equal(photoName("s", "2026-10-14", new Set(["s-2026-10-14.jpg", "s-2026-10-14-2.jpg"])), "s-2026-10-14-3.jpg"));
test("parseCookPhoto accepts a JPEG data URL and raw base64", () => {
  const b64 = "/9j/AAAA";
  assert.equal(parseCookPhoto("data:image/jpeg;base64," + b64).photoB64, b64);
  assert.equal(parseCookPhoto(b64).photoB64, b64);
  assert.equal(parseCookPhoto("").photoB64, null);
  assert.equal(parseCookPhoto(null).photoB64, null);
});
test("parseCookPhoto rejects non-JPEG, invalid alphabet, and oversize on length first", () => {
  assert.equal(parseCookPhoto("data:image/png;base64,iVBOR").error, "Photo must be a JPEG under ~4 MB.");
  assert.equal(parseCookPhoto("/9j/AA*A").error, "Photo must be a JPEG under ~4 MB.");
  const huge = "/9j/" + "A".repeat(6_000_000);
  const t0 = Date.now();
  assert.equal(parseCookPhoto(huge).error, "Photo must be a JPEG under ~4 MB.");
  assert.ok(Date.now() - t0 < 50);
});
test("todayNY uses New York date", () => assert.equal(todayNY(new Date("2026-10-15T02:30:00Z")), "2026-10-14"));

test("commitCook builds one commit with photo + recipe, retries on race", async () => {
  const calls = []; let patches = 0;
  const fetchFn = async (url, init = {}) => {
    const path = url.replace("https://api.github.com/repos/O/R", ""); const body = init.body ? JSON.parse(init.body) : null;
    calls.push([init.method || "GET", path, body]);
    assert.equal(init.headers.authorization, "Bearer T");
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    if (path === "/git/ref/heads/main") return J({ object: { sha: "HEAD" } });
    if (path === "/git/commits/HEAD") return J({ tree: { sha: "TREE" } });
    if (path.startsWith("/contents/recipes/test-soup.md")) return J({ content: Buffer.from(MD).toString("base64") });
    if (path.startsWith("/contents/recipes/photos")) return J([{ name: "test-soup-2026-10-14.jpg" }]);
    if (path === "/git/blobs") return J({ sha: "BLOB" });
    if (path === "/git/trees") return J({ sha: "NEWTREE" });
    if (path === "/git/commits") return J({ sha: "abcdef123" });
    if (path === "/git/refs/heads/main") return ++patches === 1 ? J({}, 422) : J({});
    return J({}, 404);
  };
  const r = await commitCook({ token: "T", repo: "O/R", slug: "test-soup", who: "anna", date: "2026-10-14", rating: 4, note: "yum", photoB64: "/9jAAA", fetchFn });
  assert.equal(r.photo, "photos/test-soup-2026-10-14-2.jpg"); assert.equal(patches, 2);
  const tree = calls.filter(c => c[1] === "/git/trees").at(-1)[2];
  assert.equal(tree.base_tree, "TREE");
  assert.deepEqual(tree.tree[0], { path: "recipes/photos/test-soup-2026-10-14-2.jpg", mode: "100644", type: "blob", sha: "BLOB" });
  assert.match(tree.tree[1].content, /\(anna via site, 4\/5\): yum/); assert.match(tree.tree[1].content, /photos\/test-soup-2026-10-14-2.jpg/);
  const c = calls.filter(c => c[1] === "/git/commits" && c[0] === "POST").at(-1)[2];
  assert.equal(c.message, "file: made test-soup (anna via site, 4/5)"); assert.deepEqual(c.parents, ["HEAD"]);
});
test("commitCook 404 for unknown slug", async () => {
  const fetchFn = async url => url.endsWith("/git/ref/heads/main") ? new Response('{"object":{"sha":"H"}}') : url.endsWith("/git/commits/H") ? new Response('{"tree":{"sha":"T"}}') : new Response("{}", { status: 404 });
  await assert.rejects(commitCook({ token: "T", repo: "O/R", slug: "nope", who: "crews", date: "2026-10-14", rating: 3, fetchFn }), e => e.status === 404);
});

// ---- Sign in with Ethereum (EIP-4361)
import { secp256k1, keccak_256 } from "../../functions/_lib/vendor/noble.js";
import { verifySiwe, recoverPersonal, makeNonceCookie, toChecksum, whoForAddr, parseSiwe, siweDomainFor, allowedSiweDomains } from "../../functions/_lib/siwe.js";
const SECRET = "test-session-secret", DOM = "blind-tiger.pages.dev";
const ethAddr = priv => "0x" + Buffer.from(keccak_256(secp256k1.getPublicKey(priv, false).slice(1)).slice(-20)).toString("hex");
function personalSign(msg, priv) {
  const m = new TextEncoder().encode(msg);
  const h = keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${m.length}`), ...m]));
  const s = secp256k1.sign(h, priv, { prehash: false, format: "recovered" });
  return "0x" + Buffer.from(s.slice(1)).toString("hex") + (s[0] + 27).toString(16);
}
const siweMsg = ({ domain = DOM, address, nonce, chain = 1, iat, exp, uri = `https://${DOM}` }) =>
  `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nSign in to log a cook.\n\nURI: ${uri}\nVersion: 1\nChain ID: ${chain}\nNonce: ${nonce}\nIssued At: ${iat}` + (exp ? `\nExpiration Time: ${exp}` : "");
const iso = t => new Date(t * 1000).toISOString();
const cookPriv = secp256k1.utils.randomSecretKey(), strangerPriv = secp256k1.utils.randomSecretKey();
const COOKS_ETH = `${ethAddr(cookPriv)}=crews`;
async function siweCase(o = {}) {
  const priv = o.priv || cookPriv, { nonce, value } = await makeNonceCookie(SECRET, NOW);
  const message = siweMsg({ address: toChecksum(ethAddr(priv)), nonce: o.nonce || nonce, iat: iso(o.iat ?? NOW), exp: o.exp, domain: o.domain, chain: o.chain, uri: o.uri });
  const signature = o.sig || personalSign(o.signText ?? message, o.signer || priv);
  return verifySiwe({ message, signature, cookie: o.cookie ?? `siwe_nonce=${value}`, secret: o.secret || SECRET, cooksEth: COOKS_ETH, domain: DOM, now: o.now ?? NOW });
}
test("siwe valid cook", async () => assert.equal((await siweCase()).who, "crews"));
test("siwe random key not on allowlist", async () => assert.equal((await siweCase({ priv: strangerPriv })).who, null));
test("siwe signed by someone else", async () => assert.rejects(siweCase({ signer: strangerPriv }), /signer mismatch/));
test("siwe wrong domain", async () => assert.rejects(siweCase({ domain: "evil.example" }), /domain/));
test("siweDomainFor allows pages.dev and recipes.crews.fyi, rejects others", () => {
  assert.equal(siweDomainFor(new Request("https://blind-tiger.pages.dev/api/session")), "blind-tiger.pages.dev");
  assert.equal(siweDomainFor(new Request("https://recipes.crews.fyi/r/x")), "recipes.crews.fyi");
  assert.throws(() => siweDomainFor(new Request("https://evil.example/api/session")), /domain/);
  assert.ok(allowedSiweDomains({ SITE_DOMAIN: "preview.example" }).includes("preview.example"));
  assert.equal(siweDomainFor(new Request("https://preview.example/"), { SITE_DOMAIN: "preview.example" }), "preview.example");
});
test("siweDomainFor honors X-Forwarded-Host from the recipes.crews.fyi proxy", () => {
  const req = new Request("https://blind-tiger.pages.dev/api/session", { headers: { "x-forwarded-host": "recipes.crews.fyi" } });
  assert.equal(siweDomainFor(req), "recipes.crews.fyi");
  const ignored = new Request("https://blind-tiger.pages.dev/api/session", { headers: { "x-forwarded-host": "evil.example" } });
  assert.equal(siweDomainFor(ignored), "blind-tiger.pages.dev");
});
test("siwe valid on recipes.crews.fyi", async () => {
  const host = "recipes.crews.fyi";
  const { nonce, value } = await makeNonceCookie(SECRET, NOW);
  const address = toChecksum(ethAddr(cookPriv));
  const message = siweMsg({ domain: host, address, nonce, iat: iso(NOW), uri: `https://${host}/` });
  const signature = personalSign(message, cookPriv);
  const r = await verifySiwe({ message, signature, cookie: `siwe_nonce=${value}`, secret: SECRET, cooksEth: COOKS_ETH, domain: host, now: NOW });
  assert.equal(r.who, "crews");
});
test("siwe wrong uri", async () => assert.rejects(siweCase({ uri: "https://evil.example" }), /uri/));
test("siwe wrong chain", async () => assert.rejects(siweCase({ chain: 5 }), /chain/));
test("siwe nonce mismatch", async () => assert.rejects(siweCase({ nonce: "0".repeat(32) }), /nonce/));
test("siwe missing cookie", async () => assert.rejects(siweCase({ cookie: "" }), /nonce/));
test("siwe forged cookie", async () => assert.rejects(siweCase({ secret: "other" }), /nonce/));
test("siwe stale issued-at", async () => assert.rejects(siweCase({ iat: NOW - 900 }), /expired/));
test("siwe nonce cookie expired", async () => assert.rejects(siweCase({ now: NOW + 700, iat: NOW + 650 }), /nonce expired/));
test("siwe past expiration", async () => assert.rejects(siweCase({ exp: iso(NOW - 1) }), /expired/));
test("siwe tampered message", async () => assert.rejects(siweCase({ signText: "something else" }), /signer mismatch/));
test("siwe garbage signature", async () => assert.rejects(siweCase({ sig: "0x1234" }), /signature/));
test("siwe parse + checksum + allowlist", () => {
  assert.equal(toChecksum("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"), "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
  assert.throws(() => parseSiwe("hello"), /SIWE/);
  assert.equal(whoForAddr("0xABC", "0xabc=anna"), "anna"); assert.equal(whoForAddr("0xabd", "0xabc=anna"), null);
});
test("recover matches known vector", () => {
  const priv = Uint8Array.from(Buffer.from("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318", "hex"));
  assert.equal(recoverPersonal("hi", personalSign("hi", priv)), ethAddr(priv));
  assert.equal(ethAddr(priv), "0x2c7536e3605d9c16a7a3d7b1898e529396a65c23");
});

// ---- Session cookie + AI budget
import { makeSession, readSession, readSessionFull, renewCookies, SESSION_TTL } from "../../functions/_lib/session.js";
import { onRequestGet as sessionGet } from "../../functions/api/session.js";
import { reserve, neurons, MAX_ASKS, MAX_NEURONS, MAX_TOKENS } from "../../functions/_lib/budget.js";
test("session roundtrip + tamper + expiry", async () => {
  const c = (await makeSession("s", "crews", NOW)).split(";")[0];
  assert.equal(await readSession(c, "s", NOW + 10), "crews");
  assert.equal(await readSession(c.replace("crews", "anna"), "s", NOW), null);
  assert.equal(await readSession(c, "other", NOW), null);
  assert.equal(await readSession(c, "s", NOW + 13 * 3600), "crews");
  assert.equal(await readSession(c, "s", NOW + 29 * 86400), "crews");
  assert.equal(await readSession(c, "s", NOW + 31 * 86400), null);
});
test("session cookie is a 30-day persistent cookie on Path=/", async () => {
  const full = await makeSession("s", "crews", NOW);
  assert.equal(SESSION_TTL, 2592000);
  for (const a of ["Path=/;", "Max-Age=2592000;", "HttpOnly", "Secure", "SameSite=Lax", "Expires="]) assert.ok(full.includes(a), a);
  assert.ok(!/Path=\/api/.test(full));
});
test("session slides: renewed after a day, not before; newest of two cookies wins", async () => {
  const c = (await makeSession("s", "crews", NOW)).split(";")[0];
  const env = { SESSION_SECRET: "s" };
  const id1 = { ...(await readSessionFull(c, "s", NOW + 3600)), via: "session" };
  assert.equal((await renewCookies(id1, env, NOW + 3600)).length, 0);
  const id2 = { ...(await readSessionFull(c, "s", NOW + 2 * 86400)), via: "session" };
  const r = await renewCookies(id2, env, NOW + 2 * 86400);
  assert.ok(r[0].startsWith("cook_session=crews.") && r[0].includes("Max-Age=2592000"));
  assert.ok(r[1].includes("Path=/api") && r[1].includes("Max-Age=0"));
  const newer = r[0].split(";")[0];
  const both = (await readSessionFull(c + "; " + newer, "s", NOW + 2 * 86400));
  assert.equal(both.exp, NOW + 2 * 86400 + SESSION_TTL);
  assert.equal((await renewCookies({ who: "crews", via: "google" }, env, NOW)).length, 2);
});
test("GET /api/session: 401 signed out, 200 and renewal with a day-old cookie", async () => {
  const env = { SESSION_SECRET: "s" };
  let res = await sessionGet({ request: new Request("https://x/api/session"), env });
  assert.equal(res.status, 401);
  const old = (await makeSession("s", "anna", Math.floor(Date.now() / 1000) - 2 * 86400)).split(";")[0];
  res = await sessionGet({ request: new Request("https://x/api/session", { headers: { cookie: old } }), env });
  assert.equal(res.status, 200); assert.equal((await res.json()).who, "anna");
  assert.match(res.headers.get("set-cookie") || "", /Max-Age=2592000/);
  const fresh = (await makeSession("s", "anna")).split(";")[0];
  res = await sessionGet({ request: new Request("https://x/api/session", { headers: { cookie: fresh } }), env });
  assert.equal(res.status, 200); assert.equal(res.headers.get("set-cookie"), null);
});
test("ai budget caps asks and neurons under free allocation", async () => {
  const m = new Map(), kv = { get: async k => m.get(k) ?? null, put: async (k, v) => m.set(k, v) };
  let ok = 0; while (await reserve(kv, 1, 0)) ok++;
  assert.equal(ok, MAX_ASKS);
  const m2 = new Map(), kv2 = { get: async k => m2.get(k) ?? null, put: async (k, v) => m2.set(k, v) };
  assert.ok(await reserve(kv2, MAX_NEURONS - 1, 0)); assert.equal(await reserve(kv2, 5, 0), null);
  assert.ok(MAX_NEURONS < 10000 && MAX_TOKENS <= 400 && neurons(4000, 400) < 40);
});

import { onRequestPost as cookPost } from "../../functions/api/cook.js";
test("POST /api/cook rejects an oversize photo with JSON and does not call GitHub", async () => {
  const env = { GITHUB_TOKEN: "x", SESSION_SECRET: "s", COOKS_ETH: "0xabc=crews" };
  const cookie = (await makeSession("s", "crews")).split(";")[0];
  const photo = "data:image/jpeg;base64,/9j/" + "A".repeat(6_000_000);
  const res = await cookPost({ request: new Request("https://recipes.crews.fyi/api/cook", { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ slug: "osso-buco", rating: 5, photo }) }), env });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "Photo must be a JPEG under ~4 MB.");
});
