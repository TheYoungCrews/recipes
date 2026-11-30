#!/usr/bin/env python3
"""Data for the /plan/ "Plan the week" page (stdlib only). Called by site_render.py.

For each live recipe and cocktail, every `ingredients:` name (the frontmatter list SCHEMA.md calls the matching field)
is sorted three ways, in this order:
  1. a pantry staple (kitchen/staples.md, the one editable staples list) -> ignored, never counts as missing
  2. on hand: kitchen/inventory.md, then kitchen/bar.md (bar bottles cover cocktail spirits)
  3. missing -> shows up in "Need 1 to 3 things" and the To buy list
The page groups recipes by how many are missing (see _system/web/plan-week.js). Matching is deterministic:
same rules as groceries.py (descriptor words like "fresh" or "yellow" are fine) plus a few plain extras below.

  python3 _system/scripts/plan_week.py            # summary of the groups right now
  python3 _system/scripts/plan_week.py --json     # the page data
"""
import functools, json, pathlib, re, sys, unicodedata
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import groceries as G
ROOT = pathlib.Path(__file__).resolve().parents[2]
_gm = functools.lru_cache(maxsize=None)(G.matches)

# What an ingredient can also be bought or kept as. "lemon juice" is covered by lemons in the house.
COVERS = {
    "lemon juice": ["lemon"], "lemon twist": ["lemon"], "lemon peel": ["lemon"], "lemon zest": ["lemon"],
    "lime juice": ["lime"], "lime twist": ["lime"], "lime zest": ["lime"],
    "orange peel": ["orange"], "orange twist": ["orange"], "orange zest": ["orange"],
    "egg": ["eggs"], "egg yolk": ["eggs"], "egg white": ["eggs"],
    "scallion": ["green onion"], "green onion": ["scallion"],
    "chicken broth": ["chicken stock", "bone broth"], "chicken stock": ["chicken broth", "bone broth"],
    "beef broth": ["beef stock"], "beef stock": ["beef broth"],
    "rye whiskey": ["rye"], "greek yoghurt": ["greek yogurt"], "chili crunch": ["chili crisp"],
    "all-purpose flour": ["flour"], "granulated sugar": ["sugar"], "white sugar": ["sugar"],
    "garlic clove": ["garlic"], "garlic cloves": ["garlic"], "crushed ice": ["ice"],
    "picanha": ["picanha steaks"], "bay leaf": ["bay leaves"], "bratwurst": ["fully cooked bratwurst", "pork bratwurst links"],
    "aquafaba": ["chickpeas"], "simple syrup": ["sugar"], "honey syrup": ["honey"], "brown sugar": ["sugar"],
    # Generic "miso paste" covers white/red/yellow/awase miso. A named type does not cover a different type.
    # Do not alias typed miso to bare "miso": same("miso", "white miso") would then also hit a different type.
    "white miso": ["miso paste", "shiro miso"], "shiro miso": ["miso paste", "white miso"],
    "red miso": ["miso paste", "aka miso"], "aka miso": ["miso paste", "red miso"],
    "yellow miso": ["miso paste"], "awase miso": ["miso paste"],
    "miso": ["miso paste"], "miso paste": ["miso", "white miso", "red miso", "yellow miso", "awase miso", "shiro miso", "aka miso"],
}
# Amount and garnish words that sneak into ingredient names: 'dash orange bitters', 'orange peel garnish'.
LEAD = re.compile(r"^(?:(?:a |tiny |small |big )?(?:dash|dashes|pinch|pinches|splash|squeeze|handful)(?: of)? |(?:freshly )?squeezed |packed |cans? (?:of )?|sprigs? (?:of )?|scant |leftover )+")
TRAIL = re.compile(r"(?:,? (?:for )?garnish| by weight| to taste| for serving)$")
SKIP = re.compile(r"[0-9½¼¾⅓⅔⅛⁄]|^#|:$")          # 'scant ½ teaspoon black', '## toppings', 'dressing:' are not ingredients
NOT_ITEMS = {"boneless", "skinless", "stock", "optional", "water", "filtered water", "cold water", "hot water", "tap water", "ice water"}

def fold(s):
    return unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()

@functools.lru_cache(maxsize=None)
def words(s):
    sing = lambda w: re.sub(r"(?<=[a-z])(es|s)$", "", w) if not w.endswith(("ss", "us")) else w
    return tuple(sing(w) for w in re.sub(r"[^a-z\- ]", " ", fold(s)).split() if w not in ("clove", "cloves"))

@functools.lru_cache(maxsize=None)
def same(a, b):
    """One ingredient name vs one name we have. Deterministic, no scores."""
    a, b = a.strip().lower(), b.strip().lower()
    if not a or not b: return False
    if not set(words(a)) & set(words(b)): return False               # every rule below needs a shared word
    if words(a) == words(b) or G.key(a) == G.key(b): return True
    if _gm(a, b) or _gm(b, a): return True            # 'fresh thyme' vs 'thyme', 'whole milk' vs 'milk'
    wa, wb = words(a), words(b)
    if len(wa) >= 2 and len(wb) > len(wa) and wb[-len(wa):] == wa: return True   # 'osso buco beef shanks' has 'beef shank'
    return len(wa) >= 3 and len(wb) > len(wa) and wb[:len(wa)] == wa         # 'kodiak cakes protein power cakes mix'

@functools.lru_cache(maxsize=None)
def alternatives(name):
    """'chicken broth or water' -> both. Then COVERS aliases."""
    alts = [x.strip() for x in re.split(r"\s+or\s+|\s*/\s*", name.lower()) if x.strip()]
    out = []
    for a in alts:
        for x in [a] + COVERS.get(a, []) + COVERS.get(" ".join(words(a)), []) + [short(a).lower()]:
            if x not in out: out.append(x)
    return tuple(out)

def covered(name, haves, tail=False):
    """Every have-name that covers this ingredient. tail=True (bar bottles): 'jam jam gin' is covered by 'gin'."""
    hits = []
    for h in haves:
        for hv in [x.strip() for x in re.split(r"\s+or\s+", h.lower()) if x.strip()]:
            for a in alternatives(name):
                wa, wh = words(a), words(hv)
                if same(a, hv) or (tail and wh and len(wa) > len(wh) and wa[-len(wh):] == wh):
                    if h not in hits: hits.append(h)
    return hits

def staples(root=ROOT):
    """kitchen/staples.md names, store and '(notes)' dropped: 'fresh rosemary (backyard plant)' -> 'fresh rosemary'."""
    f = pathlib.Path(root) / "kitchen/staples.md"
    return [re.sub(r"\s*\([^)]*\)", "", l[2:].split(" | ")[0]).strip().lower() for l in f.read_text().splitlines() if l.startswith("- ")]

def inv_items(path=None):
    """kitchen/inventory.md lines -> [{name, line, section}]. name is what POST /api/inventory remove matches
    (functions/_lib/inventory.js parseInvItem: one trailing parenthetical and ' | notes' dropped)."""
    f = pathlib.Path(path) if path else ROOT / "kitchen/inventory.md"
    out, sec = [], ""
    if not f.exists(): return out
    for l in f.read_text().splitlines():
        h = re.match(r"^##\s+(.+?)\s*$", l)
        if h: sec = h.group(1); continue
        if not l.startswith("- "): continue
        rest = l[2:].split(" | ")[0].strip()
        m = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", rest)
        name = (m.group(1) if m else rest).strip()
        if name: out.append({"name": name, "line": rest, "section": sec})
    return out

def bar_items(path=None):
    """kitchen/bar.md bottles we have (the Wishlist section is skipped)."""
    f = pathlib.Path(path) if path else ROOT / "kitchen/bar.md"
    out, sec = [], ""
    if not f.exists(): return out
    for l in f.read_text().splitlines():
        h = re.match(r"^##\s+(.+?)\s*$", l)
        if h: sec = h.group(1).lower(); continue
        if l.startswith("- ") and "wishlist" not in sec:
            n = re.sub(r"\s*\([^)]*\)", "", l[2:]).strip()
            if n and n.lower() not in [x.lower() for x in out]: out.append(n)
    return out

def ingredient_names(fm, body=""):
    """The recipe's `ingredients:` list, cleaned. Falls back to the Our version checklist when the list is missing."""
    raw = fm.get("ingredients")
    if isinstance(raw, str):
        raw = [x.strip() for x in raw.strip("[]").split(",")] if raw.strip() else []
    if not raw:   # block list ('ingredients:' then '- pork belly' lines) or no list at all
        m = re.search(r"^ingredients:\s*\n((?:- .+\n?)+)", body or "", re.M)
        raw = [x[2:].strip() for x in m.group(1).splitlines()] if m else []
    out = []
    for x in raw or []:
        n = re.sub(r"\s+", " ", str(x).strip().strip("'\"").lower())
        if re.search(r"\(optional\)|^optional\b", n): continue      # optional add-ins never count as missing
        n = TRAIL.sub("", LEAD.sub("", re.sub(r"\s*\([^)]*\)", "", n))).strip()
        if len(n) < 2 or SKIP.search(n) or n in NOT_ITEMS: continue
        if n not in out: out.append(n)
    return out

def classify(names, staples, inv_names, bar_names):
    """-> (needs, staples_hit). needs: [{n, inv:[...], bar:bool}] for every non-staple ingredient."""
    needs, st_hit = [], []
    for n in names:
        if covered(n, staples): st_hit.append(n); continue
        inv = covered(n, inv_names)
        bar = bool(covered(n, bar_names, tail=True))
        needs.append({"n": n, "short": short(n), "inv": inv, "bar": bar})
    return needs, st_hit

_NAMES = None
@functools.lru_cache(maxsize=None)
def short(n):
    """Generic shopping name, same override file as /groceries.txt (kitchen/grocery-names.md)."""
    global _NAMES
    if _NAMES is None: _NAMES = G.grocery_names()
    return G.short_name(n, G.have_key(n), _NAMES)

def build(items, root=ROOT):
    """items: build.py's recipe dicts (live only). Returns the page data."""
    root = pathlib.Path(root)
    st = staples(root)
    inv = inv_items(root / "kitchen/inventory.md"); bar = bar_items(root / "kitchen/bar.md")
    inv_names = [i["name"] for i in inv]
    recipes, used = [], set()
    for r in items:
        fm = {"ingredients": r.get("ingredients_raw", r.get("ingredients"))}
        needs, _ = classify(ingredient_names(fm, r.get("fm_text", "")), st, inv_names, bar)
        for x in needs: used.update(x["inv"])
        t = r.get("time_minutes") or ""
        recipes.append({"slug": r["slug"], "title": r["title"], "kind": "drink" if r["type"] in ("cocktail", "mocktail") else "food",
                        "type": r["type"], "status": r["status"], "tags": r.get("tags") or [], "rating": str(r.get("rating") or ""),
                        "last_made": str(r.get("last_made") or ""), "time": int(t) if str(t).isdigit() else None,
                        "photo": r.get("photo") or "", "needs": needs})
    return {"recipes": recipes, "inventory": [dict(i, used_by=i["name"] in used) for i in inv], "bar": bar, "staples": st}

def load_items(root=ROOT):
    """Live recipes straight from the files (for the CLI and tests)."""
    import build as B
    out = []
    for d in ["recipes", "cocktails"]:
        for f in sorted((pathlib.Path(root) / d).glob("*.md")):
            text = f.read_text(); fm, body = B.parse_fm(text)
            if not fm or fm.get("status") == "retired": continue
            out.append({**{k: fm.get(k, "") for k in ["title", "slug", "type", "status", "rating", "last_made", "time_minutes"]},
                        "tags": fm.get("tags") or [], "ingredients": fm.get("ingredients"), "fm_text": text.split("\n---", 1)[0] + "\n"})
    return out

if __name__ == "__main__":
    data = build(load_items())
    if "--json" in sys.argv: print(json.dumps(data, ensure_ascii=False, indent=1)); sys.exit(0)
    groups = {"ready": [], "near": [], "rest": []}
    for r in data["recipes"]:
        miss = [x["short"] for x in r["needs"] if not x["inv"] and not x["bar"]]
        groups["ready" if not miss else "near" if len(miss) <= 3 else "rest"].append((r["title"], miss))
    for k, v in groups.items():
        print(f"{k}: {len(v)}")
        for t, m in v[:60]: print("  ", t, "|", ", ".join(m))
