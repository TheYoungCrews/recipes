// /week/ "What's Cooking", live. A port of _system/scripts/groceries.py build() plus site_render.week_body(), so a
// signed-in phone redraws the dinners and the grocery list the moment GET /api/plan (or a save) says the plan changed,
// with no wait for a site rebuild. plans/<week>.md stays the only plan. Data: the "grocery" key of /plan.json.
// _system/tests/week-live.test.mjs runs both on the same plans and checks the output matches exactly.
// The build strips "export " and serves this file as /week-live.js.

// Python's \b is Unicode aware (é is a word character); JS's is not. rx() swaps \b for a Unicode-aware boundary.
const W = "[\\p{L}\\p{N}_]";
const BND = "(?:(?<=" + W + ")(?!" + W + ")|(?<!" + W + ")(?=" + W + "))";
const rx = (src, flags = "") => new RegExp(src.replace(/\\b/g, BND), flags.includes("u") ? flags : flags + "u");
const esc = s => s.replace(/[.*+?^$(){}|[\]\\\/]/g, "\\$&");   // no "-": the u flag rejects \- outside a class

// ---- exact fractions (Python's Fraction)
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
class Q {
  constructor(n, d = 1) { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); this.n = n / g; this.d = d / g; }
  static of(x) { return x instanceof Q ? x : new Q(x, 1); }
  add(o) { o = Q.of(o); return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  mul(o) { o = Q.of(o); return new Q(this.n * o.n, this.d * o.d); }
  div(o) { o = Q.of(o); return new Q(this.n * o.d, this.d * o.n); }
  mod(o) { o = Q.of(o); const q = Math.floor((this.n * o.d) / (this.d * o.n)); return this.add(o.mul(-q)); }
  cmp(o) { o = Q.of(o); return this.n * o.d - o.n * this.d; }
  isZero() { return this.n === 0; }
}
function parseQ(s) {
  if (s.includes("/")) { const [a, b] = s.split("/"); return new Q(parseInt(a, 10), parseInt(b, 10)); }
  if (s.includes(".")) { const [a, b] = s.split("."); const d = 10 ** b.length; return new Q(parseInt(a || "0", 10) * d + parseInt(b, 10), d); }
  return new Q(parseInt(s, 10));
}
const sum = xs => xs.reduce((a, b) => a.add(b), new Q(0));
const pyG = x => { let s = x.toPrecision(6); if (/e/.test(s)) { let [m, e] = s.split("e"); m = m.includes(".") ? m.replace(/0+$/, "").replace(/\.$/, "") : m; const n = parseInt(e, 10); return m + "e" + (n < 0 ? "-" : "+") + String(Math.abs(n)).padStart(2, "0"); } return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s; };

export const SECTIONS = ["produce", "meat and seafood", "dairy", "pantry", "frozen", "other"];
export const NIGHTS = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const UNI = [["½", "1/2"], ["¼", "1/4"], ["¾", "3/4"], ["⅓", "1/3"], ["⅔", "2/3"], ["⅛", "1/8"]];
const NUM = "(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)";
const UNITS = { lb: ["w", 16], lbs: ["w", 16], pound: ["w", 16], pounds: ["w", 16], oz: ["w", 1], ounce: ["w", 1], ounces: ["w", 1],
  cup: ["v", 48], cups: ["v", 48], tbsp: ["v", 3], tablespoon: ["v", 3], tablespoons: ["v", 3], tsp: ["v", 1], teaspoon: ["v", 1], teaspoons: ["v", 1],
  clove: ["clove", 1], cloves: ["clove", 1], sprig: ["sprig", 1], sprigs: ["sprig", 1], can: ["can", 1], cans: ["can", 1],
  bunch: ["bunch", 1], bunches: ["bunch", 1], head: ["head", 1], heads: ["head", 1], pint: ["pint", 1], pints: ["pint", 1] };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const SIZES = new Set(["small", "medium", "large"]);
const SIZE_PIECE = () => /(?<![A-Za-z0-9])(?:an?\s+)?\d+(?:\.\d+)?(?:\s*(?:to|-|–)\s*\d+(?:\.\d+)?)?(?:\s*["”″]\s*(?:(?:pieces?|pcs?)(?:\s+of)?)?|\s*-?\s*(?:inch(?:es)?|in|cm|mm)\s*(?:(?:pieces?|pcs?)(?:\s+of)?|of))(?:\s+|(?=[);,]|$))/giu;
const split1 = s => { const m = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(s); return !m ? [] : m[2] ? [m[1], m[2]] : [m[1]]; };
const words = s => s.trim() ? s.trim().split(/\s+/) : [];

function num(s) { s = s.trim(); if (s.includes(" ")) { const [a, b] = split1(s); return parseQ(a).add(parseQ(b)); } return parseQ(s); }

function fmt(q) {
  const w = Math.floor(q.n / q.d), r = new Q(q.n - w * q.d, q.d);
  const fr = { "1/2": "½", "1/4": "¼", "3/4": "¾", "1/3": "⅓", "2/3": "⅔", "1/8": "⅛" }[r.n + "/" + r.d];
  if (r.isZero()) return String(w);
  if (fr) return w ? w + fr : fr;
  return pyG(q.n / q.d);
}

export function parseLine(line) {
  const raw = line; let s = line;
  for (const [k, v] of UNI) s = s.replace(new RegExp("(\\d)" + k, "gu"), "$1 " + v).split(k).join(v);
  const optional = /^optional:?\s*/i.test(s) || /\(optional\)|,\s*optional\b/i.test(s);
  s = s.replace(/^optional:?\s*/i, ""); s = s.replace(/\s*\(optional\)/gi, "");
  s = s.replace(SIZE_PIECE(), " ");
  s = s.replace(/\s+/g, " ").trim();
  if (!new RegExp("^" + NUM).test(s)) {
    const pm = new RegExp("^([^(]+?)\\s*\\(\\s*(" + NUM + ")(?:\\s+([A-Za-z]+))?[^)]*\\)").exec(s);
    if (pm) {
      const u = pm[3] && has(UNITS, pm[3].toLowerCase()) ? pm[3] : "";
      s = [pm[2], u, pm[1].trim()].filter(Boolean).join(" ") + s.slice(pm[0].length);
    }
  }
  s = s.replace(/\s*\([^)]*\)/g, "");
  s = s.split(",")[0].split(";")[0].trim();
  s = s.replace(/\s+(?:to finish|to taste|for serving)$/i, "");
  let qty = null, unit = null, kind = null, size = null, rng = false;
  const m = new RegExp("^(" + NUM + ")(?:\\s*(?:to|-|–)\\s*(" + NUM + "))?\\s+(.*)$").exec(s);
  if (m) {
    qty = num(m[1]); let rest = m[3]; rng = !!m[2];
    if (rng) qty = [qty, num(m[2])];
    const w = split1(rest);
    if (w.length && has(UNITS, w[0].toLowerCase().replace(/\.+$/, ""))) {
      unit = w[0].toLowerCase().replace(/\.+$/, ""); kind = UNITS[unit][0]; rest = w.length > 1 ? w[1] : "";
      rest = rest.replace(/^of\s+/, "");
    } else if (w.length && SIZES.has(w[0].toLowerCase())) { size = w[0].toLowerCase(); rest = w.length > 1 ? w[1] : ""; kind = "count"; }
    else kind = "count";
    s = rest;
  }
  return { raw, qty, range: rng, unit, kind, size, name: s.trim(), optional };
}

const KEYW = rx("\\b(fresh|freshly|kosher|flaky|cold|grated|good|unsalted|thinly|finely|roughly|sliced|chopped|minced|diced|dry|dried)\\b", "g");
export function key(name) {
  let n = name.toLowerCase();
  n = n.replace(KEYW, w => (w === "dry" || w === "dried") ? w : "");
  n = n.replace(/\s+/g, " ").trim();
  n = n.replace(rx("\\bchicken broth\\b", "g"), "chicken stock");
  n = n.replace(rx("\\bscallions?\\b", "g"), "green onion");
  return (n.endsWith("ss") || n.endsWith("us")) ? n : n.replace(/(?<=[a-z])(es|s)$/, "");
}
export const haveKey = name => key(name).replace(/[\[\],#"'\x60]/g, " ").replace(/\s+/g, " ").trim();

const DESCRIPTORS = new Set(["yellow", "white", "red", "sweet", "large", "medium", "small", "fresh", "kosher", "flaky", "sea", "fine", "coarse",
  "unsalted", "salted", "whole", "grated", "freshly", "ground", "cracked", "cold", "good", "extra-virgin", "extra", "virgin",
  "light", "regular", "block", "shaved", "chopped", "diced", "sliced", "minced", "thinly", "finely", "shredded", "softened", "melted", "low-sodium", "full-fat", "plain", "yukon", "of"]);
const ALIASES = { "chili crunch": "chili crisp", "chili oil or chili crunch": "chili crisp", "chilli crisp": "chili crisp" };
const fold = x => x.normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
const sing = w => (w.endsWith("ss") || w.endsWith("us")) ? w : w.replace(/(?<=[a-z])(es|s)$/, "");
export function matches(item, staple) {
  const al = item.toLowerCase().trim(); item = has(ALIASES, al) ? ALIASES[al] : item;
  item = fold(item); staple = fold(staple);
  const it = words(item.toLowerCase().replace(/[^a-z\- ]/g, " ")).filter(w => w !== "clove" && w !== "cloves").map(sing);
  const st = words(staple.toLowerCase()).map(sing);
  for (const alt of it.join(" ").split(" or ")) {
    const a = words(alt);
    if (a.length >= st.length && a.slice(a.length - st.length).join(" ") === st.join(" ") && a.slice(0, a.length - st.length).every(w => DESCRIPTORS.has(w))) return true;
  }
  return false;
}

const SEC_FROZEN = rx("\\bfrozen\\b");
const SEC_DRINK = rx("\\b(wine|beer|bourbon|vodka|gin|rum|vermouth|sherry|brandy)\\b");
const SEC_MEAT = rx("\\b(picanha|steak|beef|chuck|short ?ribs?|brisket|chicken|thighs?|pork|bacon|sausage|lamb|turkey|shrimp|fish|salmon|barramundi|flounder|cod|scallops?|mussels|clams|crab|prosciutto|pancetta|chorizo)\\b");
const SEC_NOTMEAT = rx("\\b(stock|broth|bouillon|sauce|paste)\\b");
const SEC_DAIRY = rx("\\b(butter|milk|cream|cheese|parmesan|pecorino|feta|mozzarella|ricotta|yogurt|eggs?|cottage|mascarpone|crème fraîche|sour cream)\\b");
const SEC_NOTDAIRY = rx("\\b(coconut|peanut|almond|oat|apple) (milk|cream|butter)\\b");
const SEC_PANTRY1 = rx("\\b(dried|ground|powder|flakes|canned|can|oil|purée|puree|extract|chips|pecans|walnuts|almonds|nuts|seeds|mix|crunch|crisp|tortillas|vinegar|salsa)\\b");
const SEC_PRODUCE = rx("\\b(onions?|shallots?|garlic|mushrooms?|cremini|shiitake|potato(es)?|thyme|rosemary|sage|parsley|cilantro|basil|mint|dill|chives|limes?|lemons?|ginger|carrots?|zucchini|celery|serranos?|jalapeños?|bell peppers?|scallions?|green onions?|spinach|kale|lettuce|arugula|cabbage|tomato(es)?|squash|apples?|avocados?|cucumbers?|herbs?|greens|leeks?|fennel|broccoli|cauliflower|green beans|corn|broccolini|snap peas|bok choy|sweet potato(es)?)\\b");
const SEC_PANTRY2 = rx("\\b(stock|broth|polenta|grits|rice|pasta|orzo|spaghetti|couscous|quinoa|oats|farro|tortillas|chickpeas|olives|capers|noodles?|flour|sugar|vinegar|oil|mustard|dijon|sauce|paste|spice|salt|pepper|curry|turmeric|cumin|paprika|honey|beans|lentils|bamboo shoots|coconut milk|aminos|sambal|breadcrumbs|panko)\\b");
export function section(name) {
  const n = name.toLowerCase();
  if (SEC_FROZEN.test(n)) return "frozen";
  if (SEC_DRINK.test(n) && !n.includes("vinegar")) return "other";
  if (SEC_MEAT.test(n) && !SEC_NOTMEAT.test(n)) return "meat and seafood";
  if (SEC_DAIRY.test(n) && !SEC_NOTDAIRY.test(n)) return "dairy";
  if (SEC_PANTRY1.test(n)) return "pantry";
  if (SEC_PRODUCE.test(n)) return "produce";
  if (SEC_PANTRY2.test(n)) return "pantry";
  return "other";
}

const PREP = () => rx("\\b(?:thinly |finely |roughly )?(?:sliced|minced|chopped|diced|grated)\\s+", "gi");
const UNITS_PLURAL = { bunch: "bunches", pint: "pints" };
function plural(n) {
  const w = words(n);
  if (!w.length || w[w.length - 1].endsWith("s")) return n;
  let last = w[w.length - 1]; last = /(o|ch|sh|x)$/.test(last) ? last + "es" : last + "s";
  return [...w.slice(0, -1), last].join(" ");
}
function fmtAmount(base, kind) {
  if (kind === "w") return base.cmp(16) >= 0 && base.mod(4).isZero() ? fmt(base.div(16)) + " lb" : fmt(base) + " oz";
  if (base.cmp(12) >= 0) return fmt(base.div(48)) + " cup" + (base.cmp(48) > 0 ? "s" : "");
  if (base.cmp(3) >= 0 && base.mod(new Q(3, 2)).isZero()) return fmt(base.div(3)) + " tbsp";
  return fmt(base) + " tsp";
}
function pretty(s) { for (const [k, v] of UNI) s = s.replace(rx("\\b" + esc(v) + "\\b", "g"), k); return s; }
const SHORT = { tablespoon: "tbsp", tablespoons: "tbsp", teaspoon: "tsp", teaspoons: "tsp", pound: "lb", pounds: "lb", ounce: "oz", ounces: "oz" };
function cleanLine(e) {
  if (section(e.name) === "produce") e = { ...e, name: e.name.replace(PREP(), "") };
  if (e.unit) e = { ...e, unit: SHORT[e.unit] || e.unit };
  if (e.qty === null) return e.name ? e.name[0].toUpperCase() + e.name.slice(1) : e.raw;
  const q = e.qty, qs = e.range ? fmt(q[0]) + " to " + fmt(q[1]) : fmt(q);
  return [qs, e.unit, e.size, e.name].filter(Boolean).join(" ");
}

let uid = 0;
export function merge(entries) {
  const groups = new Map(), extra = new Map();
  for (const e of entries) {
    const k = [key(e.name), (e.kind === "w" || e.kind === "v") ? e.kind : [e.kind, e.unit ? UNITS[e.unit][0] : null, e.size]];
    if (e.qty === null || (e.range && e.kind !== "w" && e.kind !== "v")) k.push("#" + (++uid));
    const ks = JSON.stringify(k);
    if (!groups.has(ks)) groups.set(ks, { k0: k[0], es: [] });
    groups.get(ks).es.push(e);
  }
  for (const ks of [...groups.keys()].filter(ks => groups.get(ks).es[0].qty === null)) {
    const g = groups.get(ks);
    const twin = [...groups.keys()].find(j => groups.get(j).k0 === g.k0 && groups.get(j).es[0].qty !== null);
    if (twin) { if (!extra.has(twin)) extra.set(twin, []); extra.get(twin).push(...g.es); groups.delete(ks); }
  }
  const out = [];
  for (const [ks, g] of groups) {
    let es = g.es; const e0 = es[0]; let line;
    if (es.length === 1 || e0.qty === null) line = cleanLine(e0);
    else if (e0.kind === "w" || e0.kind === "v") {
      const lo = sum(es.map(e => (e.range ? e.qty[0] : e.qty).mul(UNITS[e.unit][1])));
      const hi = sum(es.map(e => (e.range ? e.qty[1] : e.qty).mul(UNITS[e.unit][1])));
      let name = es[0].name, best = [name.toLowerCase().includes("fresh") ? 1 : 0, -name.length];
      for (const e of es.slice(1)) { const s = [e.name.toLowerCase().includes("fresh") ? 1 : 0, -e.name.length]; if (s[0] > best[0] || (s[0] === best[0] && s[1] > best[1])) { best = s; name = e.name; } }
      if (section(name) === "produce") name = name.replace(PREP(), "");
      if (lo.cmp(hi) === 0) line = fmtAmount(hi, e0.kind) + " " + name;
      else {
        let u = split1(fmtAmount(hi, e0.kind))[1], m = { lb: 16, oz: 1, cup: 48, cups: 48, tbsp: 3, tsp: 1 }[u];
        if (m > 1 && (!lo.div(m).mod(new Q(1, 4)).isZero() || !hi.div(m).mod(new Q(1, 4)).isZero())) [u, m] = e0.kind === "w" ? ["oz", 1] : ["tsp", 1];
        line = fmt(lo.div(m)) + " to " + fmt(hi.div(m)) + " " + u + " " + name;
      }
    } else {
      const total = sum(es.map(e => e.qty));
      let u = e0.unit; const sz = e0.size;
      const name = total.cmp(1) > 0 && !u ? plural(e0.name) : e0.name;
      u = u ? (total.cmp(1) <= 0 || u.endsWith("s") ? u : (UNITS_PLURAL[u] || u + "s")) : null;
      line = [fmt(total), u, sz, name].filter(Boolean).join(" ");
    }
    const nice = e0.name.replace(PREP(), "").toLowerCase().replace(/[\[\],#"'\x60]/g, " ").replace(/\s+/g, " ").trim();
    es = es.concat(extra.get(ks) || []);
    const recipes = [...new Set(es.map(e => e.recipe))].sort();
    out.push({ line: pretty(line), item: e0.name, key: haveKey(nice) === haveKey(e0.name) ? nice : haveKey(e0.name), section: section(e0.name), recipes,
      optional: es.every(e => e.optional), from: es.map(e => e.raw) });
  }
  return out;
}

const DROP = () => rx("\\b(?:fresh|freshly|boneless|skinless|organic)\\b\\s*", "gi");
const CONTAINER = /^(?:packages?|bags?|jars?|boxes|box|bottles?|containers?|tubs?)\s+(?:of\s+)?/i;
export function shortName(name, k, names) {
  for (const kk of [k, haveKey(name)]) if (kk && has(names, haveKey(kk))) return names[haveKey(kk)];
  let n = name.replace(PREP(), "").replace(CONTAINER, "").replace(DROP(), "");
  n = n.replace(SIZE_PIECE(), " ");
  n = n.replace(/^(?:pieces?|pcs?)\s+(?:of\s+)?/i, "");
  n = n.replace(/\s+/g, " ").replace(/^[ ,;-]+|[ ,;-]+$/g, "");
  return n ? n[0].toUpperCase() + n.slice(1) : name;
}

/** groceries.py build() for one plan. plan: GET /api/plan ({week, starts, serves, recipes, nights, extras, on_hand, add, note}).
    data: /plan.json "grocery" ({recipes: {slug: {title, serves, time_minutes, lines, facts}}, staples, inventory, names}). */
export function buildWeek(plan, data) {
  const st = data.staples, inv = data.inventory, on_hand = (plan.on_hand || []).filter(x => x.trim());
  const haveHit = e => { const k = key(e.name); return on_hand.find(o => k === haveKey(o)) || on_hand.find(o => matches(e.name, o.toLowerCase()) || rx("\\b" + esc(o.toLowerCase())).test(e.name.toLowerCase())) || null; };
  const AND = /\s+(?:and|&)\s+/;
  const anyHit = (list, e) => { const parts = e.name.split(AND);
    return list.find(s => matches(e.name, s)) || (parts.length > 1 && parts.every(x => list.some(s => matches(x, s))) ? parts.map(x => list.find(s => matches(x, s))).join(", ") : null) || null; };
  const entries = [], skS = [], skH = [], skI = [], meals = [];
  const recipes = plan.recipes || [], nights = (plan.nights && plan.nights.length) ? plan.nights : recipes.map(() => "any");
  const pairs = recipes.slice(0, Math.min(recipes.length, nights.length)).map((s, i) => [s, nights[i]]).concat((plan.extras || []).map(x => [x, "extra"]));
  for (const [slug, night] of pairs) {
    const r = data.recipes[slug] || { title: slug, serves: "", time_minutes: "", lines: [] };
    meals.push({ slug, title: r.title, night: NIGHTS[night] || (night !== "extra" ? "Any night" : "Anytime"), kind: night === "extra" ? "extra" : "dinner", serves: r.serves, time_minutes: r.time_minutes });
    for (const line of r.lines) {
      if (line.startsWith("#")) continue;
      const e = parseLine(line); e.recipe = slug;
      if (!e.name || /^(?:cold |warm |hot |tap )?water$/i.test(e.name.trim())) continue;
      const hit = anyHit(st, e);
      if (hit) { e.staple = hit; skS.push(e); continue; }
      let h = haveHit(e); if (h) { e.have = h; skH.push(e); continue; }
      h = anyHit(inv, e); if (h) { e.inventory = h; skI.push(e); continue; }
      entries.push(e);
    }
  }
  for (const x of plan.add || []) {
    const e = parseLine(x); e.recipe = "added";
    let h = haveHit(e); if (h) { e.have = h; skH.push(e); continue; }
    h = anyHit(inv, e); if (h) { e.inventory = h; skI.push(e); } else entries.push(e);
  }
  const items = merge(entries);
  for (const i of items) i.short = shortName(i.item, i.key, data.names);
  const sections = SECTIONS.map(s => ({ section: s, items: items.filter(i => i.section === s && !i.optional).map(i => i.line) })).filter(s => s.items.length);
  const check = [...new Set(skS.flatMap(e => e.staple.split(", ")))].sort();
  const have = [];
  for (const o of on_hand) { const got = merge(skH.filter(e => e.have === o)); have.push(...(got.length ? got.map(i => ({ line: i.line, on_hand: o })) : [{ line: o, on_hand: o }])); }
  const in_house = merge(skI).map(i => ({ line: i.line, short: shortName(i.item, i.key, data.names), inventory: [...new Set(skI.filter(e => haveKey(e.name) === haveKey(i.item)).map(e => e.inventory))].sort().join(", ") }));
  return { week: plan.week, starts: plan.starts, serves: plan.serves || "2", plan_file: "plans/" + plan.week + ".md", exists: plan.exists !== false,
    meals, on_hand: plan.on_hand || [], note: (plan.note || "").trim(), sections, optional: items.filter(i => i.optional).map(i => i.line),
    staples_assumed: check, have, in_house, detail: items };
}

// ---- markup: the same as site_render.week_body()
export const E = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function weekSpan(starts) {
  const [y, m, d] = starts.split("-").map(Number), a = new Date(Date.UTC(y, m - 1, d)), b = new Date(Date.UTC(y, m - 1, d + 6));
  return MON[a.getUTCMonth()] + " " + a.getUTCDate() + " to " + (b.getUTCMonth() !== a.getUTCMonth() ? MON[b.getUTCMonth()] + " " : "") + b.getUTCDate();
}
const rmbtn = (slug, title) => ' <button type=button class=rmweek data-week-slug="' + E(slug) + '" data-week-remove data-title="' + E(title) + '" hidden>Remove</button><span class=wkmsg role=status></span>';
export function weekBody(g, facts) {
  const meals = [], extras = [];
  for (const m of g.meals) {
    const li = '<li><b><a href="/r/' + E(m.slug) + '">' + E(m.title) + "</a></b>" + rmbtn(m.slug, m.title) + "<br><span class=meta>" + (m.kind !== "extra" ? E(m.night) + " · " : "") + E(facts[m.slug] || "") + "</span></li>";
    (m.kind === "extra" ? extras : meals).push(li);
  }
  const keys = new Map(); for (const i of g.detail) keys.set(i.line, i.key);
  const gli = x => keys.get(x) ? '<li><label><input type=checkbox class=have data-have="' + E(keys.get(x)) + '" hidden><span>' + E(x) + "</span></label></li>" : "<li>" + E(x) + "</li>";
  let gl = g.sections.map(sec => "<h3>" + E(sec.section) + "</h3><ul>" + sec.items.map(gli).join("") + "</ul>").join("") || "<p>Nothing to buy beyond staples.</p>";
  if (g.optional.length) gl += "<h3>optional</h3><ul>" + g.optional.map(gli).join("") + "</ul>";
  if (g.have.length) gl += "<h3>Already have</h3><ul class=got>" + g.have.map(h => '<li><label><input type=checkbox class=have data-have="' + E(h.on_hand) + '" checked hidden><span>' + E(h.line) + "</span></label></li>").join("") + "</ul>";
  if (g.in_house && g.in_house.length) gl += "<h3>In the house</h3><ul class=got>" + g.in_house.map(h => "<li><span>" + E(h.line) + "</span></li>").join("") + "</ul>";
  const body = ["<h2>Dinners</h2><ul class=meals>" + (meals.join("") || '<li class=none>Nothing planned yet. <a href="/plan/">Plan the week</a></li>') + "</ul>"];
  if (extras.length) body.push("<h2>Also this week <small>bakes, sides, anytime</small></h2><ul class=meals>" + extras.join("") + "</ul>");
  body.push("<h2>Grocery list</h2><p class=havemsg role=status hidden>Check what you already have or just bought. It moves to Already have and goes into the inventory.</p><div class=gl>" + gl + "</div>");
  if (g.staples_assumed.length) body.push("<p class=staples>Not on the list because we keep them stocked: " + E(g.staples_assumed.join(", ")) + ". Running low? Add them.</p>");
  return body.join("\n");
}

// ---- Page (browser only): week-btn.js fetches GET /api/plan (on load, on focus, after each save) and fires "kitchen:plan".
if (typeof document !== "undefined" && document.getElementById("wklive")) (function () {
  const box = document.getElementById("wklive");
  let data = null, loading = null, last = null;
  const invAdd = new Set(), invDel = new Set();
  const getData = () => loading || (loading = fetch("/plan.json", { credentials: "same-origin" }).then(r => r.ok ? r.json() : null).then(d => (data = d && d.grocery)).catch(() => { loading = null; return null; }));
  function draw() {
    if (!data || !last) return;
    const inv = data.inventory.filter(n => !invDel.has(n)).concat([...invAdd].filter(n => !data.inventory.includes(n)));
    const facts = {}; for (const s in data.recipes) facts[s] = data.recipes[s].facts || "";
    const g = buildWeek(last, { ...data, inventory: inv });
    const msg = box.querySelector(".havemsg"), keep = msg && !msg.hidden ? msg.textContent : "";
    box.innerHTML = weekBody(g, facts);
    if (box.dataset.week !== g.week) { const n = document.getElementById("wknote"); if (n) n.hidden = true; }
    box.dataset.week = g.week;
    const sp = document.getElementById("wkspan"); if (sp && g.starts) sp.textContent = weekSpan(g.starts);
    box.dataset.live = "1";
    if (window.KWEEK && window.KWEEK.paint) window.KWEEK.paint();
    const m2 = box.querySelector(".havemsg"); if (m2 && keep) m2.textContent = keep;
  }
  document.addEventListener("kitchen:plan", ev => {
    const d = ev.detail || {}; if (!d.plan) return;
    last = d.plan;
    const inv = d.inventory || {};
    for (const a of inv.added || []) { const n = String(a && a.name || a).toLowerCase(); invAdd.add(n); invDel.delete(n); }
    for (const r of inv.removed || []) { const n = String(r).toLowerCase(); invDel.add(n); invAdd.delete(n); }
    if (data) draw(); else getData().then(draw);
  });
})();
