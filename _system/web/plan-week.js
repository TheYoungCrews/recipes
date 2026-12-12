// /plan/ "Plan the week". Pure helpers are exported for node tests (_system/tests/plan-week.test.mjs);
// the build strips "export " and serves this file as /plan-week.js. Data: window.PLAN from _system/scripts/plan_week.py.
// Saving goes through the same POST /api/plan that "+ Add to What's Cooking" uses, one recipe at a time, so
// plans/<week>.md stays the single source of truth and /week/ plus /groceries.txt rebuild from it.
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

/** What Save sends to POST /api/plan. plan: {recipes, extras}.
    Drinks are never added or taken off from /plan/: a cocktail already on the week (added from its own page) stays as it is. */
export function planDiff(picks, plan, recipes = []) {
  const drinks = new Set(recipes.filter(r => !isMeal(r)).map(r => r.slug));
  const cur = new Set([...(plan && plan.recipes || []), ...(plan && plan.extras || [])]), want = new Set(picks);
  return { add: [...want].filter(s => !cur.has(s) && !drinks.has(s)), remove: [...cur].filter(s => !want.has(s) && !drinks.has(s)) };
}

// ---- Page (browser only)
if (typeof document !== "undefined" && document.getElementById("plan")) (function () {
  const D = window.PLAN || { recipes: [], inventory: [] };
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [].slice.call(el.querySelectorAll(s));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ny = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const today = ny();
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const invNames = new Set(D.inventory.map(i => low(i.name)));
  let used = new Set(load("planUsed", []).filter(n => invNames.has(n)));   // drops names the rebuild already took off
  let draft = load("planDraft", null), picks = new Set(draft || []), plan = null, filter = "all", signedIn = false;
  const byslug = new Map(D.recipes.map(r => [r.slug, r]));
  const hdrs = () => window.KAUTH && window.KAUTH.headers ? window.KAUTH.headers() : { "content-type": "application/json" };
  let queue = Promise.resolve();
  function post(url, body) {
    const run = () => fetch(url, { method: "POST", credentials: "same-origin", headers: hdrs(), body: JSON.stringify(body) })
      .then(r => r.json().then(j => ({ ok: r.ok, status: r.status, j }), () => ({ ok: r.ok, status: r.status, j: {} })));
    const p = queue.then(run, run); queue = p.catch(() => {}); return p;
  }
  const saveDraft = () => { draft = [...picks]; store("planDraft", draft); };
  const inPlan = s => !!plan && (plan.recipes.includes(s) || plan.extras.includes(s));
  const stars = v => { const n = parseFloat(v); return n ? "★".repeat(Math.floor(n)) + (n % 1 >= .5 ? "½" : "") : ""; };

  function card(x, list) {
    const r = x.r, on = picks.has(r.slug);
    const facts = [r.time ? r.time + " min" : "", stars(r.rating), r.status === "to-try" ? "to try" : r.status === "favorite" ? "favorite" : ""].filter(Boolean).join(" · ");
    const ov = on ? [] : overlap(r, list, used);
    return `<li class="pc${on ? " on" : ""}" data-slug="${esc(r.slug)}">
<div class=pct><a href="/r/${esc(r.slug)}" class=pcn>${esc(r.title)}</a><button type=button class="wkbtn pick${on ? " on" : ""}" aria-pressed="${on}">${on ? "✓ In the week" : "+ Add to week"}</button></div>
<div class=meta>${esc(facts)}${inPlan(r.slug) ? ' · <b class=inwk>on What’s Cooking</b>' : ""}</div>
${x.nudge ? `<div class=nudge>⭐ ${esc(x.nudge)}</div>` : ""}
${x.miss.length ? `<div class=need>Need: ${x.miss.map(m => `<span>${esc(m)}</span>`).join("")}</div>` : '<div class=need ok>Have everything</div>'}
${ov.length ? `<div class=ov>Already buying ${esc(ov.join(", "))} for your picks</div>` : ""}</li>`;
  }

  function render() {
    const g = groupRecipes(D.recipes, { used, today, filter });
    const list = toBuy(mealPicks(), D.recipes, used);
    const was = {}; $$(".pg").forEach(el => { was[el.id] = $("details", el).open; });
    const sec = (id, title, sub, xs, open) => `<section class=pg id=g-${id}><details${(("g-" + id) in was ? was["g-" + id] : open) ? " open" : ""}><summary><h2>${title} <small>${xs.length}</small></h2><p class=meta>${sub}</p></summary>
<ul class=pcs>${xs.map(x => card(x, list)).join("") || '<li class="pc none">Nothing here with this filter.</li>'}</ul></details></section>`;
    $("#groups").innerHTML =
      sec("ready", "Ready to cook", "Everything is in the house or a pantry staple.", g.ready, true) +
      sec("near", "Need 1 to 3 things", "A short trip. The missing items are listed on each card.", g.near, true) +
      sec("rest", "Everything else", "Needs 4 or more things.", g.rest, false);
    paintBuy(list);
  }

  // Picks shown on this page: meals only. Drinks already on the week stay in picks so Save leaves them alone.
  const mealPicks = () => [...picks].filter(s => isMeal(byslug.get(s)));

  function paintBuy(list) {
    const shown = mealPicks();
    list = list || toBuy(shown, D.recipes, used);
    const diff = planDiff([...picks], plan, D.recipes);
    $("#bar-count").textContent = `${shown.length} pick${shown.length === 1 ? "" : "s"} · ${list.length} to buy`;
    const pk = shown.map(s => byslug.get(s));
    $("#picks").innerHTML = pk.length ? pk.map(r => `<li><a href="/r/${esc(r.slug)}">${esc(r.title)}</a>${inPlan(r.slug) ? " <small>already on</small>" : ""} <button type=button class=unpick data-slug="${esc(r.slug)}" aria-label="Take ${esc(r.title)} off">×</button></li>`).join("") : "<li class=none>Tap + Add to week on a recipe.</li>";
    $("#buy").innerHTML = list.length ? list.map(x => `<li><span>${esc(x.name)}</span>${x.slugs.length > 1 ? `<small class=cov>covers ${x.slugs.length} picks</small>` : ""}</li>`).join("") : `<li class=none>${pk.length ? "Nothing to buy. You have it all." : "Nothing yet."}</li>`;
    const sh = shared(list);
    $("#shared").textContent = sh.length ? "Smart buys: " + sh.join(", ") + "." : "";
    $("#shared").hidden = !sh.length;
    const off = diff.remove.map(s => (byslug.get(s) || { title: s }).title);
    $("#offwk").textContent = off.length ? "Save also takes off: " + off.join(", ") + "." : "";
    $("#offwk").hidden = !off.length;
    $("#save").disabled = !diff.add.length && !diff.remove.length;
    $("#save").textContent = plan ? (diff.add.length || diff.remove.length ? `Save to the week (${diff.add.length + diff.remove.length} change${diff.add.length + diff.remove.length === 1 ? "" : "s"})` : "Saved") : "Save to the week";
    if (!plan) $("#save").disabled = !shown.length;
  }

  function paintInv() {
    const secs = {};
    for (const i of D.inventory) (secs[i.section || "Other"] = secs[i.section || "Other"] || []).push(i);
    $("#inv").innerHTML = Object.keys(secs).map(s => `<h3>${esc(s)}</h3><ul>` + secs[s].map(i => {
      const u = used.has(low(i.name));
      return `<li class="${u ? "gone" : ""}${i.used_by ? " hot" : ""}"><span>${esc(i.line)}</span><button type=button class=useup data-name="${esc(i.name)}">${u ? "Undo" : "Used it up"}</button></li>`;
    }).join("") + "</ul>").join("");
    $("#invcount").textContent = D.inventory.length - used.size;
  }

  const say = t => { const m = $("#msg"); m.textContent = t; m.hidden = !t; };
  const sayInv = t => { const m = $("#invmsg"); m.textContent = t; m.hidden = !t; };

  function needSignIn(slot, sayFn) {
    if (!window.KAUTH || !window.KAUTH.signIn) { sayFn("Sign in on a recipe page first, then come back."); return; }
    window.KAUTH.signIn(slot, sayFn);
  }

  function loadPlan() {
    return fetch("/api/plan", { credentials: "same-origin", headers: hdrs() }).then(r => {
      if (r.ok) return r.json().then(p => { signedIn = true; return p; });
      return fetch("/week.json").then(x => x.ok ? x.json() : null).then(w => {
        if (!w || !w.meals) return null;
        return { week: w.week, starts: w.starts, recipes: w.meals.filter(m => m.kind !== "extra").map(m => m.slug), extras: w.meals.filter(m => m.kind === "extra").map(m => m.slug), public: true };
      });
    }).catch(() => null).then(p => {
      if (p) {
        plan = { recipes: p.recipes || [], extras: p.extras || [], week: p.week, starts: p.starts, public: !!p.public };
        if (!draft) picks = new Set([...plan.recipes, ...plan.extras]);
        if (p.starts) {
          const d = new Date(p.starts + "T12:00:00");
          $("#wk").textContent = "Week of " + d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ". ";
        }
      }
      $("#signin").hidden = signedIn;
      render(); paintInv();
    });
  }

  document.addEventListener("click", ev => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.classList.contains("pick")) {
      const s = b.closest("[data-slug]").dataset.slug;
      picks.has(s) ? picks.delete(s) : picks.add(s); saveDraft(); render();
    } else if (b.classList.contains("unpick")) {
      picks.delete(b.dataset.slug); saveDraft(); render();
    } else if (b.classList.contains("chip")) {
      filter = b.dataset.f; $$(".chip").forEach(c => c.classList.toggle("on", c === b)); render();
    } else if (b.id === "bar-open" || b.id === "sheet-close") {
      const sh = $("#sheet"), open = b.id === "bar-open" ? sh.hidden : false;
      sh.hidden = !open; $("#bar-open").setAttribute("aria-expanded", String(open));
    } else if (b.id === "save") save();
    else if (b.id === "signin-btn") needSignIn($("#gsi"), t => { $("#signmsg").textContent = t; });
    else if (b.classList.contains("useup")) useUp(b);
  });

  async function save() {
    if (!signedIn) {
      say("Sign in to save. Your picks are kept on this phone.");
      needSignIn($("#gsi2"), say);
      return;
    }
    const diff = planDiff([...picks], plan, D.recipes);
    if (!diff.add.length && !diff.remove.length) return say("Nothing to change.");
    $("#save").disabled = true; say("Saving...");
    let done = 0, fail = [], week = plan.week, last = null;
    for (const [action, list] of [["add", diff.add], ["remove", diff.remove]]) {
      for (const slug of list) {
        const x = await post("/api/plan", { slug, action }).catch(() => ({ ok: false, j: {} }));
        if (x.ok) { done++; last = x.j.plan || last; week = x.j.week || week; }
        else fail.push((byslug.get(slug) || { title: slug }).title + (x.j && x.j.error ? " (" + x.j.error + ")" : ""));
        say(`Saving... ${done} of ${diff.add.length + diff.remove.length}`);
      }
    }
    if (last) plan = { ...plan, recipes: last.recipes, extras: last.extras, week };
    if (!fail.length) { draft = null; try { localStorage.removeItem("planDraft"); } catch (e) {} }
    say(fail.length ? `Saved ${done}. Couldn't save: ${fail.join(", ")}. Try again.`
      : `Saved to ${week}: ${diff.add.length} added${diff.remove.length ? ", " + diff.remove.length + " taken off" : ""}. What’s Cooking and the grocery list update in about a minute.`);
    render();
  }

  async function useUp(b) {
    const name = b.dataset.name, undo = used.has(low(name));
    if (!signedIn) { sayInv("Sign in to change the inventory."); needSignIn($("#gsi3"), sayInv); return; }
    b.disabled = true; sayInv("Saving...");
    const x = await post("/api/inventory", { action: undo ? "add" : "remove", items: [name] }).catch(() => ({ ok: false, j: {} }));
    b.disabled = false;
    if (!x.ok) return sayInv((x.j && x.j.error) || "Couldn't save. Try again.");
    undo ? used.delete(low(name)) : used.add(low(name));
    store("planUsed", [...used]);
    sayInv(undo ? `${name} is back in the inventory.` : `${name} is off the inventory. Recipes that needed it moved groups.`);
    paintInv(); render();
  }

  if (window.KAUTH && window.KAUTH.onSignedIn) window.KAUTH.onSignedIn.push(() => { $("#gsi").innerHTML = ""; loadPlan().then(() => { if (signedIn) { say(""); sayInv(""); } }); });
  render(); paintInv(); loadPlan();
})();
