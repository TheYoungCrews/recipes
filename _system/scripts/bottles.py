"""Bottle taxonomy for /cocktails/. Reads each cocktail's frontmatter `ingredients` and works out which real bottles
(spirits, amari, vermouths, liqueurs, wine, beer) it needs. Bar basics (ice, citrus, bitters, syrups, herbs, eggs, mixers...)
never count. Anything unrecognized is reported by build.py as a WARN so a new ingredient never silently disappears."""
import re

# slug, label, group. Order inside a group is display order.
BOTTLES = [
    ("gin", "Gin", "spirits"), ("rum", "Rum", "spirits"), ("bourbon", "Bourbon", "spirits"), ("rye", "Rye", "spirits"),
    ("tequila", "Tequila", "spirits"), ("mezcal", "Mezcal", "spirits"), ("cognac", "Cognac", "spirits"), ("applejack", "Applejack", "spirits"),
    ("cynar", "Cynar", "amari"), ("campari", "Campari", "amari"), ("aperol", "Aperol", "amari"), ("amaro-nonino", "Amaro Nonino", "amari"),
    ("amaro-montenegro", "Amaro Montenegro", "amari"), ("fernet-branca", "Fernet-Branca", "amari"), ("sapelo-aperitivo", "Sapelo Aperitivo", "amari"),
    ("sweet-vermouth", "Sweet vermouth", "amari"), ("dry-vermouth", "Dry vermouth", "amari"), ("blanco-vermouth", "Blanco vermouth", "amari"),
    ("cocchi-americano", "Cocchi Americano", "amari"), ("chamberyzette", "Chambéryzette", "amari"), ("lillet-blanc", "Lillet Blanc", "amari"), ("tawny-port", "Tawny port", "amari"),
    ("st-germain", "St-Germain", "liqueurs"), ("orange-liqueur", "Orange liqueur", "liqueurs"), ("licor-43", "Licor 43", "liqueurs"),
    ("coffee-liqueur", "Coffee liqueur", "liqueurs"), ("banana-liqueur", "Banana liqueur", "liqueurs"), ("pear-liqueur", "Pear liqueur", "liqueurs"),
    ("maraschino", "Maraschino", "liqueurs"), ("creme-de-cassis", "Crème de cassis", "liqueurs"), ("creme-de-mure", "Crème de mûre", "liqueurs"),
    ("sparkling-wine", "Sparkling wine", "wine"), ("white-wine", "White wine", "wine"), ("rose-wine", "Rosé", "wine"), ("beer", "Beer", "wine"),
]
LABEL = {s: l for s, l, _ in BOTTLES}
GROUPS = [("spirits", "Spirits"), ("amari", "Amari and vermouth"), ("liqueurs", "Liqueurs"), ("wine", "Wine and beer")]

# Ordered rules, first match wins. A string result is one bottle, a tuple means "either of these" (e.g. plain whiskey),
# None means a bar basic that is ignored.
RULES = [
    # basics that contain a bottle word, caught first
    (r"bitters", None), (r"ginger", None), (r"sparkling water|soda water|club soda|tonic|filtered water|hot water|^water$", None),
    (r"syrup|simple|agave|honey|maple|sugar|molasses", None),
    (r"apple cider|cider$", None), (r"vinegar|olive|brine|oil$|tomato", None),
    # bottles
    (r"chamb[eé]ryzette|strawberry vermouth", "chamberyzette"),
    (r"cocchi americano", "cocchi-americano"),
    (r"lillet", "lillet-blanc"), (r"tawny port|\bport\b", "tawny-port"),
    (r"blanco vermouth|mata blanco|bianco vermouth", "blanco-vermouth"),
    (r"dry vermouth|extra dry|dry white vermouth|noilly prat|dolin dry", "dry-vermouth"),
    (r"sweet vermouth|red vermouth|vermut rojo|punt e mes|carpano|cocchi storico|cocchi di torino|bitter sweet vermouth", "sweet-vermouth"),
    (r"\bcynar\b", "cynar"), (r"\bcampari\b", "campari"), (r"\baperol\b", "aperol"),
    (r"nonino", "amaro-nonino"), (r"montenegro", "amaro-montenegro"), (r"fernet", "fernet-branca"), (r"sapelo", "sapelo-aperitivo"),
    (r"st[- ]?germain|elderflower", "st-germain"),
    (r"orange liqueur|cointreau|grand marnier|triple sec", "orange-liqueur"),
    (r"licor 43", "licor-43"), (r"coffee liqueur|kahlua|kahlúa", "coffee-liqueur"), (r"banana liqueur", "banana-liqueur"),
    (r"pear liqueur", "pear-liqueur"), (r"maraschino", "maraschino"), (r"cassis", "creme-de-cassis"), (r"creme de mure|crème de mûre", "creme-de-mure"),
    (r"\bgin\b|jam ?jam|roku|tanqueray|condesa|london dry|ford's|hendrick", "gin"),
    (r"\brum\b|el dorado|flor de ca[nñ]a|santa teresa|hamilton|smith & cross|appleton|planteray|plantation|rhum", "rum"), (r"tequila", "tequila"), (r"mezcal", "mezcal"), (r"cognac", "cognac"), (r"applejack", "applejack"),
    (r"bourbon rye", ("bourbon", "rye")), (r"bourbon", "bourbon"), (r"\brye\b", "rye"), (r"whiskey|whisky", ("bourbon", "rye")),
    (r"champagne|prosecco|cava|sparkling wine", "sparkling-wine"), (r"chardonnay|white wine", "white-wine"), (r"ros[eé] wine|rose wine", "rose-wine"),
    (r"\bipa\b|\bbeer\b", "beer"),
    # basics
    (r"\bice\b|\bwater\b|juice|lemon|lime|orange|grapefruit|twist|wheel|peel|garnish|cherry|cranberr|apple|pear|strawberr|fruit", None),
    (r"basil|mint|rosemary|thyme|herb|nutmeg|cinnamon|clove|star anise|vanilla|pepper|salt|spice", None),
    (r"aquafaba|egg|milk|cream|half-and-half|butter", None),
    (r"tea|earl grey|english breakfast|coffee|espresso", None), (r"olive|brine", None),
]
RULES = [(re.compile(p, re.I), v) for p, v in RULES]

def classify(ing):
    """One ingredient string -> ('bottle', needs) or ('basic', None) or ('unknown', None). needs is a tuple of acceptable slugs."""
    s = ing.strip().lower()
    for rx, v in RULES:
        if rx.search(s):
            if v is None: return "basic", None
            return "bottle", (v,) if isinstance(v, str) else v
    return "unknown", None

def needs_of(ingredients):
    """-> (needs, unknown). needs: list of tuples of acceptable slugs, one per distinct bottle the drink calls for."""
    needs, unknown = [], []
    for ing in ingredients:
        kind, n = classify(ing)
        if kind == "bottle" and n not in needs: needs.append(n)
        elif kind == "unknown": unknown.append(ing)
    # a vague "whiskey" is already covered when the drink also names a specific bourbon or rye
    if ("bourbon", "rye") in needs and any(n in needs for n in (("bourbon",), ("rye",))): needs.remove(("bourbon", "rye"))
    return needs, unknown

def build(items):
    """Metadata for /cocktails/: the bottle chips (only bottles some cocktail uses, with counts) and each drink's needs."""
    drinks, uses, unknown = {}, {}, []
    for r in items:
        needs, unk = needs_of(r.get("ingredients") or [])
        drinks[r["slug"]] = {"needs": [list(n) for n in needs], "line": subtitle(needs, flavors_of(r.get("ingredients") or [], slug=r["slug"]))}
        unknown += [f'{r["slug"]}.md: unrecognized ingredient "{u}" (add it to _system/scripts/bottles.py)' for u in unk]
        for slug in {s for n in needs for s in n}: uses[slug] = uses.get(slug, 0) + 1
    chips = [{"slug": s, "label": l, "group": g, "count": uses[s]} for s, l, g in BOTTLES if s in uses]
    chips.sort(key=lambda c: -c["count"])   # most useful bottles first inside each group (stable, so ties keep the BOTTLES order)
    return {"bottles": chips, "labels": {s: LABEL[s] for s in uses}, "drinks": drinks}, unknown

# Defining flavor ingredients for the secondary line under each cocktail name: (pattern, label). First match wins per ingredient.
# Garnish-only words (peel, twist, wheel, garnish, sprig) and ice, water, bitters, eggs, salt and spices never show.
FLAVORS = [
    (r"lemon juice|meyer lemon|^lemon$|freshly squeezed lemon", "lemon"), (r"lime juice", "lime"),
    (r"grapefruit juice", "grapefruit"), (r"pineapple juice", "pineapple"), (r"cranberry", "cranberry"), (r"apple cider", "apple cider"),
    (r"apple pie syrup", "apple pie syrup"), (r"tomato water", "tomato"), (r"espresso", "espresso"), (r"coffee", "coffee"),
    (r"black tea|english breakfast", "black tea"), (r"earl grey", "Earl Grey tea"), (r"\bmint\b", "mint"), (r"basil", "basil"),
    (r"strawberr", "strawberry"), (r"\bpear\b", "pear"), (r"brown butter", "brown butter"),
    (r"heavy cream|half-and-half|whole milk|\bcream\b|\bmilk\b", "cream"), (r"honey", "honey"), (r"maple", "maple"),
    (r"pecan", "pecan"), (r"banana", "banana"), (r"ginger beer", "ginger beer"), (r"tonic", "tonic"), (r"peach", "peach"),
]
FLAVORS = [(re.compile(p, re.I), l) for p, l in FLAVORS]
GARNISH = re.compile(r"peel|twist|wheel|garnish|sprig|dried", re.I)

SKIP_FLAVOR_FOR = {"whole milk": ("rosita-milk-washed",)}   # milk here is only the wash, not a flavor

def flavors_of(ingredients, limit=2, slug=""):
    out = []
    for ing in ingredients:
        s = ing.strip().lower()
        if classify(s)[0] != "basic" or GARNISH.search(s) or slug in SKIP_FLAVOR_FOR.get(s, ()): continue
        for rx, lab in FLAVORS:
            if rx.search(s):
                if lab not in out: out.append(lab)
                break
    return out[:limit]

# How a bottle reads inside the line: generic names lowercase, brand names keep their capitals.
LINE_LABEL = {"sweet-vermouth": "sweet vermouth", "dry-vermouth": "dry vermouth", "blanco-vermouth": "blanco vermouth",
              "sparkling-wine": "sparkling wine", "white-wine": "white wine", "rose-wine": "rosé", "beer": "beer",
              "orange-liqueur": "orange liqueur", "coffee-liqueur": "coffee liqueur", "banana-liqueur": "banana liqueur",
              "pear-liqueur": "pear liqueur"}

def subtitle(needs, flavors):
    """'Gin, sweet vermouth, Cynar, lemon'. Each bottle need shows its label (or 'bourbon or rye' for a choice)."""
    parts = []
    for n in needs:
        parts.append(" or ".join(LINE_LABEL.get(b, LABEL.get(b, b)) if len(n) == 1 else LINE_LABEL.get(b, LABEL.get(b, b)).lower() for b in n))
    fl = [f for f in flavors if not (f == "coffee" and any("coffee-liqueur" in n for n in needs))]
    line = ", ".join(parts + fl)
    return line[:1].upper() + line[1:]
