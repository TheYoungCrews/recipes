// /plan/ "Plan the week". Pure helpers are exported for node tests (_system/tests/plan-week.test.mjs);
// the build strips "export " and serves this file as /plan-week.js. Data: window.PLAN from _system/scripts/plan_week.py.
// Every tap saves right away through the same POST /api/plan that "+ Add to What's Cooking" uses, one recipe per tap, so
// plans/<week>.md stays the single source of truth. The page re-reads GET /api/plan on focus and every few seconds,
// so Crews and Anna see each other's picks; nothing ever sends a remove for a recipe that phone didn't tap.
// "Used it up" goes through POST /api/inventory {action: "remove"} (the same exact-name remove the Reminders shortcut uses).

export const QUICK_TAGS = ["quick-20", "weeknight-30", "weeknight-45"];
export const NUDGE_DAYS = 28;

const low = s => String(s || "").trim().toLowerCase();

/** Missing short names for one recipe. used: Set of lowercase inventory names tapped "used it up" on this page. */
export function missing(r, used = new Set()) {
  const out = [], seen = new Set();
  for (const x of r.needs || []) {
    const have = x.bar || (x.inv || []).some(n => !used.has(low(n)));
    if (have) continue;
    const k = low(x.short || x.n);
    if (!seen.has(k)) { seen.add(k); out.push(x.short || x.n); }
  }
  return out;
}

/** 0 missing -> ready, 1 to 3 -> near, else rest. */
export const groupFor = n => n === 0 ? "ready" : n <= 3 ? "near" : "rest";

/** Days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a, b) {
  const p = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
  return Math.round((p(b) - p(a)) / 864e5);
}

/** Highly rated (4 or more) and not made in the last NUDGE_DAYS days. Returns a short reason or "". */
export function nudge(r, today) {
  const rating = parseFloat(r.rating);
  if (!(rating >= 4)) return "";
  if (!r.last_made) return `Rated ${rating}, not made in a while`;
  const d = daysBetween(r.last_made, today);
  if (!(d >= NUDGE_DAYS)) return "";
  const w = Math.floor(d / 7);
  return `Rated ${rating}, last made ${w >= 8 ? Math.round(d / 30) + " months" : w + " weeks"} ago`;
}

/** Plan the week is for meals only: cocktails and mocktails never show on /plan/. */
export const isMeal = r => !!r && r.kind !== "drink";

export function matchesFilter(r, f) {
  if (!isMeal(r)) return false;
  switch (f) {
    case "favorite": return r.status === "favorite";
    case "to-try": return r.status === "to-try";
    case "quick": return r.kind === "food" && ((r.time != null && r.time <= 45) || (r.tags || []).some(t => QUICK_TAGS.includes(t)));
    default: return true;
  }
}

/** Groups in display order, meals only. Within a group: nudges first, then favorites, higher rating, fewer missing, title. */
export function groupRecipes(recipes, { used = new Set(), today = "", filter = "all" } = {}) {
  const g = { ready: [], near: [], rest: [] };
  for (const r of recipes) {
    if (!matchesFilter(r, filter)) continue;
    const miss = missing(r, used);
    g[groupFor(miss.length)].push({ r, miss, nudge: nudge(r, today) });
  }
  const rank = x => [x.nudge ? 0 : 1, x.r.status === "favorite" ? 0 : 1, -(parseFloat(x.r.rating) || 0), x.miss.length, low(x.r.title)];
  const cmp = (a, b) => { const A = rank(a), B = rank(b); for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1; return 0; };
  for (const k of Object.keys(g)) g[k].sort(cmp);
  return g;
}

/** Running To buy list across picks, deduped by name. [{name, slugs}] most-shared first, then A to Z. */
export function toBuy(picks, recipes, used = new Set()) {
  const by = new Map(recipes.map(r => [r.slug, r])), items = new Map();
  for (const s of picks) {
    const r = by.get(s); if (!r) continue;
    for (const name of missing(r, used)) {
      const k = low(name);
      if (!items.has(k)) items.set(k, { name, slugs: [] });
      if (!items.get(k).slugs.includes(s)) items.get(k).slugs.push(s);
    }
  }
  return [...items.values()].sort((a, b) => b.slugs.length - a.slugs.length || (low(a.name) < low(b.name) ? -1 : low(a.name) > low(b.name) ? 1 : 0));
}

/** "Cilantro covers 3 picks": To buy items that more than one pick needs. */
export const shared = list => list.filter(x => x.slugs.length > 1).map(x => `${x.name} covers ${x.slugs.length} picks`);

/** Items this recipe needs that the To buy list already has (so it costs nothing extra). */
export function overlap(r, list, used = new Set()) {
  const have = new Set(list.map(x => low(x.name)));
  return missing(r, used).filter(n => have.has(low(n)));
}

/** On the week right now, counting taps still saving. pending: Map slug -> wanted state (true on, false off). */
export function isOn(slug, plan, pending) {
  if (pending && pending.has(slug)) return pending.get(slug);
  return !!plan && ((plan.recipes || []).includes(slug) || (plan.extras || []).includes(slug));
}

/** Meal picks on the week (saved or saving). Drinks added from their own pages are never shown here, and never touched. */
export function weekPicks(plan, pending, recipes) {
  const meals = new Set(recipes.filter(isMeal).map(r => r.slug));
  const all = [...(plan && plan.recipes || []), ...(plan && plan.extras || []), ...(pending ? pending.keys() : [])];
  return [...new Set(all)].filter(s => meals.has(s) && isOn(s, plan, pending));
}

/** Tap-to-save. Each tap sends exactly one {slug, action, week} to POST /api/plan (the same atomic call as the recipe pages),
    shows the new state right away, rolls back with an error if the save fails, and never sends a remove for anything the
    phone did not tap, so two people planning at once can't erase each other's picks.
    post(body) -> Promise<{ok, status, j}>. A refresh (GET /api/plan) is only applied when no tap is saving and none finished
    since it started, so a slow refresh can't undo a fresh tap. */
export function makeToggler({ post, onChange = () => {}, onError = () => {} }) {
  const pending = new Map(), latest = new Map();
  let plan = null, seq = 0, writes = 0, inflight = 0;
  return {
    pending,
    get plan() { return plan; },
    get busy() { return inflight > 0; },
    stamp: () => writes,
    load(p) { plan = p; onChange(); },
    refresh(p, stamp) { if (inflight || stamp !== writes) return false; plan = p; onChange(); return true; },
    toggle(slug) {
      const want = !isOn(slug, plan, pending), id = ++seq;
      pending.set(slug, want); latest.set(slug, id); inflight++; onChange();
      const done = x => {
        inflight--; writes++;
        if (x.ok && x.j && x.j.plan) plan = { ...plan, ...x.j.plan, week: x.j.week || (plan && plan.week) };
        if (latest.get(slug) === id) { pending.delete(slug); latest.delete(slug); }
        if (!x.ok) onError(slug, want, x);
        onChange();
        return x;
      };
      return post({ slug, action: want ? "add" : "remove", week: plan && plan.week }).then(done, () => done({ ok: false, status: 0, j: {} }));
    },
  };
}

export const POLL_MS = 10000;

// ---- Page (browser only)
if (typeof document !== "undefined" && document.getElementById("plan")) (function () {
  const D = window.PLAN || { recipes: [], inventory: [] };
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [].slice.call(el.querySelectorAll(s));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ny = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const today = ny();
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  try { localStorage.removeItem("planDraft"); } catch (e) {}   // old full-list drafts: gone, the live plan is the only list
  const invNames = new Set(D.inventory.map(i => low(i.name)));
  let used = new Set(load("planUsed", []).filter(n => invNames.has(n)));   // drops names the rebuild already took off
  let filter = "all", signedIn = false, getting = false, toastT = 0;
  const byslug = new Map(D.recipes.map(r => [r.slug, r]));
  const hdrs = () => window.KAUTH && window.KAUTH.headers ? window.KAUTH.headers() : { "content-type": "application/json" };
  let queue = Promise.resolve();
  function post(url, body) {
    const run = () => fetch(url, { method: "POST", credentials: "same-origin", headers: hdrs(), body: JSON.stringify(body) })
      .then(r => r.json().then(j => ({ ok: r.ok, status: r.status, j }), () => ({ ok: r.ok, status: r.status, j: {} })));
    const p = queue.then(run, run); queue = p.catch(() => {}); return p;
  }
  const say = (t, ms = 4000) => { const m = $("#msg"); m.textContent = t; m.hidden = !t; clearTimeout(toastT); if (t && ms) toastT = setTimeout(() => { m.hidden = true; }, ms); };
  const sayInv = t => { const m = $("#invmsg"); m.textContent = t; m.hidden = !t; };
  const title = s => (byslug.get(s) || { title: s }).title;
  const T = makeToggler({
    post: body => post("/api/plan", body),
    onChange: () => render(),
    onError: (slug, want, x) => {
      if (x.status === 409 && x.j && x.j.stale) { say(x.j.error, 8000); refreshNow(true); return; }
      say("Couldn't " + (want ? "add " : "take off ") + title(slug) + ". " + ((x.j && x.j.error) || "Check your connection and try again."), 8000);
      refreshNow(true);
    },
  });
  const stars = v => { const n = parseFloat(v); return n ? "★".repeat(Math.floor(n)) + (n % 1 >= .5 ? "½" : "") : ""; };
  const on = s => isOn(s, T.plan, T.pending);

  function card(x, list) {
    const r = x.r, o = on(r.slug), saving = T.pending.has(r.slug);
    const facts = [r.time ? r.time + " min" : "", stars(r.rating), r.status === "to-try" ? "to try" : r.status === "favorite" ? "favorite" : ""].filter(Boolean).join(" · ");
    const ov = o ? [] : overlap(r, list, used);
    return '<li class="pc' + (o ? " on" : "") + '" data-slug="' + esc(r.slug) + '">' +
      '<div class=pct><a href="/r/' + esc(r.slug) + '" class=pcn>' + esc(r.title) + '</a><button type=button class="wkbtn pick' + (o ? " on" : "") + (saving ? " busy" : "") + '" aria-pressed="' + o + '"' + (saving ? " aria-busy=true" : "") + ">" + (o ? "✓ In the week" : "+ Add to week") + "</button></div>" +
      "<div class=meta>" + esc(facts) + "</div>" +
      (x.nudge ? "<div class=nudge>⭐ " + esc(x.nudge) + "</div>" : "") +
      (x.miss.length ? "<div class=need>Need: " + x.miss.map(m => "<span>" + esc(m) + "</span>").join("") + "</div>" : "<div class=\"need ok\">Have everything</div>") +
      (ov.length ? "<div class=ov>Already buying " + esc(ov.join(", ")) + " for your picks</div>" : "") + "</li>";
  }

  function render() {
    const picks = weekPicks(T.plan, T.pending, D.recipes);
    const g = groupRecipes(D.recipes, { used, today, filter });
    const list = toBuy(picks, D.recipes, used);
    const was = {}; $$(".pg").forEach(el => { was[el.id] = $("details", el).open; });
    const sec = (id, title, sub, xs, open) => '<section class=pg id=g-' + id + "><details" + ((("g-" + id) in was ? was["g-" + id] : open) ? " open" : "") + "><summary><h2>" + title + " <small>" + xs.length + "</small></h2><p class=meta>" + sub + "</p></summary>" +
      "<ul class=pcs>" + (xs.map(x => card(x, list)).join("") || '<li class="pc none">Nothing here with this filter.</li>') + "</ul></details></section>";
    $("#groups").innerHTML =
      sec("ready", "Ready to cook", "Everything is in the house or a pantry staple.", g.ready, true) +
      sec("near", "Need 1 to 3 things", "A short trip. The missing items are listed on each card.", g.near, true) +
      sec("rest", "Everything else", "Needs 4 or more things.", g.rest, false);
    paintBuy(picks, list);
  }

  function paintBuy(picks, list) {
    $("#bar-count").textContent = picks.length + " pick" + (picks.length === 1 ? "" : "s") + " · " + list.length + " to buy" + (T.busy ? " · saving" : "");
    $("#picks").innerHTML = picks.length ? picks.map(s => '<li><a href="/r/' + esc(s) + '">' + esc(title(s)) + "</a>" + (T.pending.has(s) ? " <small>saving</small>" : "") + ' <button type=button class=unpick data-slug="' + esc(s) + '" aria-label="Take ' + esc(title(s)) + ' off">×</button></li>').join("") : "<li class=none>Tap + Add to week on a recipe.</li>";
    $("#buy").innerHTML = list.length ? list.map(x => "<li><span>" + esc(x.name) + "</span>" + (x.slugs.length > 1 ? "<small class=cov>covers " + x.slugs.length + " picks</small>" : "") + "</li>").join("") : "<li class=none>" + (picks.length ? "Nothing to buy. You have it all." : "Nothing yet.") + "</li>";
    const sh = shared(list);
    $("#shared").textContent = sh.length ? "Smart buys: " + sh.join(", ") + "." : "";
    $("#shared").hidden = !sh.length;
  }

  function paintInv() {
    const secs = {};
    for (const i of D.inventory) (secs[i.section || "Other"] = secs[i.section || "Other"] || []).push(i);
    $("#inv").innerHTML = Object.keys(secs).map(s => "<h3>" + esc(s) + "</h3><ul>" + secs[s].map(i => {
      const u = used.has(low(i.name));
      return '<li class="' + (u ? "gone" : "") + (i.used_by ? " hot" : "") + '"><span>' + esc(i.line) + '</span><button type=button class=useup data-name="' + esc(i.name) + '">' + (u ? "Undo" : "Used it up") + "</button></li>";
    }).join("") + "</ul>").join("");
    $("#invcount").textContent = D.inventory.length - used.size;
  }

  function needSignIn(slot, sayFn) {
    if (!window.KAUTH || !window.KAUTH.signIn) { sayFn("Sign in on a recipe page first, then come back."); return; }
    window.KAUTH.signIn(slot, sayFn);
  }
  function weekLabel(p) {
    if (!p || !p.starts) return;
    const d = new Date(p.starts + "T12:00:00");
    $("#wk").textContent = "Week of " + d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ". ";
  }

  // The live plan: signed in, GET /api/plan (no cache); signed out, the public /week.json (read only).
  function loadPlan() {
    return fetch("/api/plan", { credentials: "same-origin", headers: hdrs(), cache: "no-store" }).then(r => {
      if (r.ok) return r.json().then(p => { signedIn = true; return p; });
      return fetch("/week.json").then(x => x.ok ? x.json() : null).then(w => {
        if (!w || !w.meals) return null;
        return { week: w.week, starts: w.starts, recipes: w.meals.filter(m => m.kind !== "extra").map(m => m.slug), extras: w.meals.filter(m => m.kind === "extra").map(m => m.slug), public: true };
      });
    }).catch(() => null).then(p => {
      if (p) { T.load({ recipes: p.recipes || [], extras: p.extras || [], week: p.week, starts: p.starts }); weekLabel(p); }
      $("#signin").hidden = signedIn;
      render(); paintInv();
    });
  }
  // Keep both phones in sync: on focus, coming back to the tab, and every POLL_MS while the page is visible.
  function refreshNow(force) {
    if (!signedIn || getting || (!force && document.visibilityState === "hidden") || T.busy) return;
    getting = true; const st = T.stamp();
    fetch("/api/plan", { credentials: "same-origin", headers: hdrs(), cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(p => { getting = false; if (p && T.refresh({ recipes: p.recipes || [], extras: p.extras || [], week: p.week, starts: p.starts }, st)) weekLabel(p); })
      .catch(() => { getting = false; });
  }
  setInterval(() => refreshNow(false), POLL_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshNow(false); });
  window.addEventListener("focus", () => refreshNow(false));
  window.addEventListener("pageshow", e => { if (e.persisted) refreshNow(false); });

  document.addEventListener("click", ev => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.classList.contains("pick") || b.classList.contains("unpick")) {
      const s = b.dataset.slug || b.closest("[data-slug]").dataset.slug;
      if (!signedIn) { say("Sign in to add to the week. Both phones see the same list.", 0); needSignIn($("#gsi"), t => { $("#signmsg").textContent = t; }); $("#signin").hidden = false; return; }
      if (b.classList.contains("unpick") && !on(s)) return;
      T.toggle(s).then(x => { if (x.ok && x.j.changed !== false) say((on(s) ? "Added " : "Took off ") + title(s) + "."); });
    } else if (b.classList.contains("chip")) {
      filter = b.dataset.f; $$(".chip").forEach(c => c.classList.toggle("on", c === b)); render();
    } else if (b.id === "bar-open" || b.id === "sheet-close") {
      const sh = $("#sheet"), open = b.id === "bar-open" ? sh.hidden : false;
      sh.hidden = !open; $("#bar-open").setAttribute("aria-expanded", String(open));
    } else if (b.id === "signin-btn") needSignIn($("#gsi"), t => { $("#signmsg").textContent = t; });
    else if (b.classList.contains("useup")) useUp(b);
  });

  async function useUp(b) {
    const name = b.dataset.name, undo = used.has(low(name));
    if (!signedIn) { sayInv("Sign in to change the inventory."); needSignIn($("#gsi3"), sayInv); return; }
    b.disabled = true; sayInv("Saving...");
    const x = await post("/api/inventory", { action: undo ? "add" : "remove", items: [name] }).catch(() => ({ ok: false, j: {} }));
    b.disabled = false;
    if (!x.ok) return sayInv((x.j && x.j.error) || "Couldn't save. Try again.");
    undo ? used.delete(low(name)) : used.add(low(name));
    store("planUsed", [...used]);
    sayInv(undo ? name + " is back in the inventory." : name + " is off the inventory. Recipes that needed it moved groups.");
    paintInv(); render();
  }

  if (window.KAUTH && window.KAUTH.onSignedIn) window.KAUTH.onSignedIn.push(() => { $("#gsi").innerHTML = ""; loadPlan().then(() => { if (signedIn) { say(""); sayInv(""); } }); });
  render(); paintInv(); loadPlan();
})();
