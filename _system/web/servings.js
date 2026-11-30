// Servings picker (2 / 4 / 6) on food recipe pages: the home page recipe views and /r/<slug>.
// Pure helpers are exported for node tests (_system/tests/servings.test.mjs); the build strips "export "
// and serves this file as /servings.js. The page markup is <div class=srv data-serves=N data-slug=S hidden>
// plus [data-scale=ing] and [data-scale=step] around the ingredient list and steps (site_render.py).
// Scaling is display only: the recipe files, /r/<slug>.md and /recipes.json keep the recipe's own yield.

export const OPTIONS = [2, 4, 6];
const UF = "½¼¾⅓⅔⅛⅜⅝⅞";
const UFV = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8 };
const NUM = `(?:\\d+\\s?[${UF}]|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*\\.\\d+|\\d+|[${UF}])`;
const QTY = new RegExp(`(?<![\\w/.#$])(${NUM})(?:(\\s*(?:-|–|—|to)\\s*)(${NUM}))?(?![\\d/])`, "g");
// What follows a number that makes it a size, time or temperature, never an amount.
const NOT_AMOUNT = /^\s*-?\s*(?:°|º|degrees?\b|deg\b|inch(?:es)?\b|-?in\b|in\.|"|”|cm\b|mm\b|minutes?\b|mins?\b|hours?\b|hrs?\b|h\b|seconds?\b|secs?\b|days?\b|weeks?\b|months?\b|x\b|×|%|percent\b|servings?\b|people\b|ppl\b|portions?\b|am\b|pm\b|:\d)/i;
const SMALL_METRIC = "g|grams?|gr|ml|mL|milliliters?|millilitres?|cl|dl";
const BIG_METRIC = "kg|kilograms?|kilos?|l|L|liters?|litres?";
const IMPERIAL = "fl\\.?\\s?oz|oz\\.?|ounces?|-ounce|lbs?\\.?|pounds?|-pound|cups?|c\\.|tbsp\\.?|tbs\\.?|tablespoons?|tsp\\.?|teaspoons?|qts?|quarts?|pints?|pt|gallons?|barspoons?|bsp|dash(?:es)?|drops?|shots?|jiggers?|pinch(?:es)?";
const COUNTU = "cloves?|cans?|jars?|packages?|pkgs?|packets?|bunch(?:es)?|sprigs?|slices?|stalks?|ribs?|heads?|pieces?|fillets?|filets?|links?|sticks?|eggs?|yolks?|whites?|leaves|large|medium|small|bags?|boxes?|cartons?|bottles?|knobs?|thighs?|breasts?|shanks?|steaks?|chops?|tortillas?|limes?|lemons?|oranges?|onions?|shallots?|carrots?|potatoes|tomatoes|peppers?|chil(?:e|i)s?|scallions?|whole";
const UNIT_RE = new RegExp(`^\\s*(?:${SMALL_METRIC}|${BIG_METRIC}|${IMPERIAL}|${COUNTU})(?![a-z])`, "i");
const SMALL_RE = new RegExp(`^\\s*(?:${SMALL_METRIC})(?![a-z])`);
const BIG_RE = new RegExp(`^\\s*(?:${BIG_METRIC})(?![a-z])`);
const IMP_RE = new RegExp(`^\\s*(?:${IMPERIAL})(?![a-z])`, "i");
const EGG_RE = /^\s*(?:(?:large|medium|small|extra-large|jumbo|whole|big)\s+)?(?:eggs?|egg\s+(?:yolks?|whites?)|yolks?|whites?)\b/i;
const CLOVE_RE = /^\s*(?:(?:large|medium|small|big|fat)\s+)?cloves?\b/i;
const WHOLE_RE = /^\s*(?:(?:fresh|dried|large|small)\s+)?(?:bay\s+)?(?:leaf|leaves|sprigs?|star anise|cinnamon sticks?|dried chil(?:e|i)s?)\b/i;   // "1 1/3 bay leaves" reads wrong: round to whole
const CONTAINER = "cans?|jars?|packages?|pkgs?|bags?|boxes?|cartons?|bottles?|tins?|containers?|tubs?|blocks?";
const PAREN_SIZE = new RegExp(`\\([^()]*\\)\\s*-?\\s*(?:${CONTAINER})\\b`, "gi");
const NUM_SIZE = new RegExp(`${NUM}\\s*-?\\s*(?:${IMPERIAL}|${SMALL_METRIC}|${BIG_METRIC})\\s*-?\\s*(?:${CONTAINER})\\b`, "gi");
const CONVERSION_BEFORE = new RegExp(`${NUM}\\s*-?\\s*(?:${IMPERIAL}|${SMALL_METRIC}|${BIG_METRIC})\\s*$`, "i");
const LEAD_OK = /^[\s(~≈]*(?:about|approx\.?|approximately|roughly|around|scant|heaping|generous|plus|up to)?[\s~≈]*$/i;

/** "1 1/2" -> 1.5, "1½" -> 1.5, "⅓" -> 0.333, ".5" -> 0.5. NaN if not a number. */
export function parseNum(s) {
  s = String(s).trim();
  let m = new RegExp(`^(\\d+)\\s?([${UF}])$`).exec(s);
  if (m) return +m[1] + UFV[m[2]];
  if (UFV[s] !== undefined) return UFV[s];
  m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s);
  if (m) return +m[3] ? +m[1] + m[2] / m[3] : NaN;
  m = /^(\d+)\/(\d+)$/.exec(s);
  if (m) return +m[2] ? m[1] / m[2] : NaN;
  return /^(\d+|\d*\.\d+)$/.test(s) ? parseFloat(s) : NaN;
}

const gcd = (a, b) => b ? gcd(b, a % b) : a;

/** 1.5 -> "1 1/2"; snaps to the closest fraction over the given denominators. */
export function fraction(v, dens = [8, 3]) {
  let best = null;
  for (const d of dens) {
    const n = Math.round(v * d), err = Math.abs(n / d - v);
    if (!best || err < best.err - 1e-9) best = { n, d, err };
  }
  let { n, d } = best;
  const whole = Math.floor(n / d); n -= whole * d;
  if (!n) return String(whole);
  const g = gcd(n, d); n /= g; d /= g;
  return whole ? `${whole} ${n}/${d}` : `${n}/${d}`;
}

/** Kind of amount, from the text right after the number. */
export function kindOf(after, leading) {
  if (SMALL_RE.test(after)) return "metric";
  if (BIG_RE.test(after)) return "metric-big";
  if (EGG_RE.test(after)) return "egg";
  if (CLOVE_RE.test(after)) return "clove";
  if (WHOLE_RE.test(after)) return "whole";
  if (IMP_RE.test(after)) return "volume";
  return "count";   // "2 medium carrots", "1 can", "4 shanks", a bare leading number
}

/** Friendly display of a scaled amount. */
export function formatAmount(v, kind) {
  if (!(v > 0)) return "0";
  if (kind === "metric") return String(v >= 100 ? Math.round(v / 5) * 5 : Math.max(1, Math.round(v)));
  if (kind === "metric-big") return String(Math.round(v * 100) / 100);
  if (kind === "egg" || kind === "clove" || kind === "whole") return String(Math.max(1, Math.round(v)));
  if (kind === "tsp") return v < 0.125 ? "1/8" : v >= 10 ? fraction(v, [2]) : fraction(v, [8]);
  if (kind === "count") return v < 0.25 ? "1/4" : v >= 10 ? String(Math.round(v)) : fraction(v, [4, 3]);
  // volume and anything measured: nearest 1/8 (or a third when that is closer)
  if (v >= 20) return String(Math.round(v));
  if (v >= 10) return fraction(v, [2]);
  return v < 0.125 ? "1/8" : fraction(v, [8, 3]);
}

const PLURAL = { cup: "cups", tablespoon: "tablespoons", teaspoon: "teaspoons", pound: "pounds", ounce: "ounces", clove: "cloves", can: "cans",
  jar: "jars", egg: "eggs", sprig: "sprigs", slice: "slices", stalk: "stalks", rib: "ribs", piece: "pieces", quart: "quarts", pint: "pints",
  gallon: "gallons", gram: "grams", liter: "liters", fillet: "fillets", head: "heads", link: "links", stick: "sticks", bag: "bags", box: "boxes",
  bunch: "bunches", bottle: "bottles", package: "packages", tin: "tins", carton: "cartons", container: "containers", shank: "shanks", yolk: "yolks", lemon: "lemons", lime: "limes", carrot: "carrots",
  shallot: "shallots", thigh: "thighs", breast: "breasts", steak: "steaks", tortilla: "tortillas", knob: "knobs", sheet: "sheets", handful: "handfuls", pack: "packs", packet: "packets", dozen: "dozen", leaf: "leaves" };
const SINGULAR = Object.fromEntries(Object.entries(PLURAL).map(([a, b]) => [b, a]));

function protectedSpans(text) {
  const out = [];
  for (const re of [PAREN_SIZE, NUM_SIZE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/**
 * Scale the amounts in one ingredient line (mode "line") or in the (parenthetical) amounts of one step (mode "step").
 * Returns the text unchanged when factor is 1. leading=false when this text does not start the line.
 * Rules: the first number on a line is the amount; later numbers count only with a unit after them ("12 oz", "60 ml",
 * "3 cloves") or after "of" ("zest of 1 lemon"). Sizes, times and temperatures ("2-inch", "4 minutes", "325°F") and
 * can sizes ("1 (28 oz) can") never change. Lines without a number ("salt, to taste", "a pinch") stay as they are.
 */
export function scaleText(text, factor, { mode = "line", leading = true } = {}) {
  if (!text || factor === 1 || !(factor > 0)) return text;
  if (mode === "step") {
    // Only the amounts in parentheses ("the flour (1 cup)"), and not a metric twin of an amount the sentence
    // itself gives ("1 to 2 teaspoons (5 to 10 ml)"): that sentence amount is not scaled, so neither is its twin.
    return text.replace(/\(([^()]*)\)/g, (all, inner, at) =>
      CONVERSION_BEFORE.test(text.slice(Math.max(0, at - 40), at)) ? all : "(" + scaleLine(inner, factor, true) + ")");
  }
  return scaleLine(text, factor, leading);
}

function scaleLine(text, factor, leading) {
  const prot = protectedSpans(text);
  const notes = [];
  let out = "", last = 0, seenAmount = false, m;
  QTY.lastIndex = 0;
  while ((m = QTY.exec(text))) {
    const start = m.index, end = start + m[0].length;
    const after = text.slice(end, end + 40);
    const before = text.slice(0, start);
    // "onion (1, diced)", "eggs (2)": a number that opens a parenthesis after the name is that item's amount,
    // unless the parenthesis is a size or a rate ("(1- to 1 1/2-inch-thick)", "(1 per bowl)").
    const parenLead = /\(\s*(?:about|approx\.?|roughly|around|up to|scant)?\s*$/i.test(before)
      && !/^[^)]*(?:inch|thick|\bcm\b|\bmm\b|"|°|\bper\b|\beach\b)/i.test(text.slice(start));
    const isLead = (leading && !seenAmount && LEAD_OK.test(before)) || parenLead;
    seenAmount = true;
    if (prot.some(([a, b]) => start >= a && start < b)) continue;
    if (NOT_AMOUNT.test(after)) continue;
    if (/^[^,;)]*\bper\b/i.test(after)) continue;                         // "1 per bowl" is a rate, not a total
    if (!isLead && /^\s*[a-z.]+\s+each\b/i.test(after)) continue;          // "2 cans, 10½ ounces each": the can size
    if (!isLead && !UNIT_RE.test(after) && !/\bof\s+$/i.test(before)) continue;
    let a = parseNum(m[1]), b = m[3] ? parseNum(m[3]) : NaN;
    if (!(a >= 0)) continue;
    let sep = m[2];
    if (m[3] && /^\s*-\s*$/.test(sep) && b < 1 && Number.isInteger(a)) { a += b; b = NaN; }   // "1-1/2" is one and a half
    let kind = kindOf(after, isLead);
    if (kind === "count" && /\b(?:eggs?|yolks?)\b[^,;]{0,12}$/i.test(before)) kind = "egg";   // "egg yolks (2, beaten)"
    const sa = a * factor, sb = b * factor, range = b >= 0;
    // Small cup and tablespoon amounts read better one unit down: 1/6 cup -> 2 2/3 tbsp, 1/2 tbsp -> 1 1/2 tsp.
    const unitM = kind === "volume" && /^(\s*)(cups?|c\.|tbsp\.?|tbs\.?|tablespoons?|Tbsp)(?![a-z])/i.exec(after);
    if (unitM && Math.abs(factor - 1) > 1e-9) {
      let unit = /^c/i.test(unitM[2]) ? "cup" : "tbsp", x = sa, y = sb;
      const top = () => (range ? y : x);
      if (unit === "cup" && top() < 0.25) { x *= 16; y *= 16; unit = "tbsp"; }
      if (unit === "tbsp" && top() < 1) { x *= 3; y *= 3; unit = "tsp"; }
      if (x !== sa) {
        out += text.slice(last, start) + formatAmount(x, "tsp" === unit ? "tsp" : kind) + (range ? sep + formatAmount(y, "tsp" === unit ? "tsp" : kind) : "") + unitM[1] + unit;
        last = end + unitM[0].length; QTY.lastIndex = last;
        continue;
      }
    }
    if (kind === "volume" && /^\s*(?:tsp\.?|teaspoons?)(?![a-z])/i.test(after)) kind = "tsp";
    let shown = formatAmount(sa, kind);
    if (range && formatAmount(sb, kind) !== shown) shown += sep + formatAmount(sb, kind);   // "3–4 cloves" halved is "2 cloves", not "2–2"
    if (kind === "egg" && !range && Math.abs(Math.max(1, Math.round(sa)) - sa) > 0.05) notes.push(`rounded from ${fraction(sa, [4, 3])}`);
    const many = parseNum(range ? formatAmount(sb, kind) : shown) > 1;
    out += text.slice(last, start) + shown;
    last = end;
    // "1 cups" / "2 clove": fix the word right after the number
    // ("1 (28 oz) can" -> "2 (28 oz) cans": the word after a can-size note counts too)
    const w = /^(\s+(?:\([^()]*\)\s*)?(?:(?:large|medium|small|extra-large|big|whole|fresh|bay)\s+)?)([A-Za-z]+)\b/.exec(text.slice(end));
    if (w) {
      const low = w[2].toLowerCase();
      let to = many ? PLURAL[low] : SINGULAR[low];
      if (to) {
        if (w[2][0] !== low[0]) to = to[0].toUpperCase() + to.slice(1);
        out += w[1] + to; last = end + w[0].length; QTY.lastIndex = last;
      }
    }
  }
  out += text.slice(last);
  if (notes.length) out += ` (${notes.join("; ")})`;
  return out;
}

/** The recipe's own yield from frontmatter: "6" -> 6, "4-6" -> 4, "" / "(amount not given)" -> 0. */
export function baseServes(v) {
  const m = /^\s*(\d+)/.exec(String(v == null ? "" : v));
  const n = m ? +m[1] : 0;
  return n >= 1 && n <= 100 ? n : 0;
}

/** Buttons to show: 2, 4, 6, plus the recipe's own yield when it is something else. */
export function optionsFor(base) {
  return base && !OPTIONS.includes(base) ? [...OPTIONS, base].sort((a, b) => a - b) : OPTIONS.slice();
}

/** The saved choice for a recipe if it is still offered, else the recipe's own yield. */
export function pickInitial(base, saved) {
  const n = parseInt(saved, 10);
  return optionsFor(base).includes(n) ? n : base;
}

// ---- Page wiring (browser only)
function wire(box) {
  const base = baseServes(box.getAttribute("data-serves"));
  const slug = box.getAttribute("data-slug") || "";
  const scope = box.closest("article") || box.closest("main") || document;
  if (!base) return;
  const lines = [];
  scope.querySelectorAll("[data-scale=ing] li, [data-scale=ing] label > span:not(.have)").forEach(el => lines.push({ el, mode: "line" }));
  scope.querySelectorAll("[data-scale=step] li:not(.grp)").forEach(el => lines.push({ el, mode: "step" }));
  const nodes = [];
  for (const { el, mode } of lines) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let first = true, n;
    while ((n = w.nextNode())) {
      if (!n.nodeValue.trim()) continue;
      nodes.push({ n, orig: n.nodeValue, mode, leading: first });
      first = false;
    }
  }
  const scalable = nodes.filter(x => x.mode === "line" && scaleText(x.orig, 2, x) !== x.orig);
  if (!scalable.length) return;   // nothing with an amount to scale
  const stepScaled = f => nodes.some(x => x.mode === "step" && scaleText(x.orig, f, x) !== x.orig);
  const key = "srv:" + slug;
  let saved = null;
  try { saved = localStorage.getItem(key); } catch (e) {}
  const seg = box.querySelector(".srvseg"), note = box.querySelector(".srvnote");
  seg.innerHTML = "";
  const btns = optionsFor(base).map(n => {
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "radio"); b.dataset.n = n;
    b.textContent = n;
    if (n === base && !OPTIONS.includes(n)) { b.classList.add("orig"); b.setAttribute("aria-label", n + " servings, as written"); }
    else b.setAttribute("aria-label", n + " servings");
    b.addEventListener("click", () => apply(n, true));
    seg.appendChild(b);
    return b;
  });
  function apply(n, store) {
    const f = n / base;
    for (const x of nodes) x.n.nodeValue = scaleText(x.orig, f, x);
    btns.forEach(b => { const on = +b.dataset.n === n; b.setAttribute("aria-checked", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; });
    if (n === base) note.textContent = `As written, this makes ${base}.`;
    else note.textContent = `Scaled from ${base}. ` + (stepScaled(f) ? "Amounts in the steps are scaled too. " : `Amounts in the steps are for the original ${base}. `) + `Times are for ${base}, so go by doneness.`;
    if (store) { try { n === base ? localStorage.removeItem(key) : localStorage.setItem(key, String(n)); } catch (e) {} }
  }
  seg.addEventListener("keydown", e => {
    if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
    const i = btns.findIndex(b => b.getAttribute("aria-checked") === "true");
    const j = (i + (/Right|Down/.test(e.key) ? 1 : btns.length - 1)) % btns.length;
    e.preventDefault(); btns[j].click(); btns[j].focus();
  });
  apply(pickInitial(base, saved), false);
  box.hidden = false;
}

export function initServings(root) {
  (root || document).querySelectorAll(".srv[data-serves]").forEach(box => { try { wire(box); } catch (e) {} });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => initServings());
  else initServings();
}
