// node --test _system/tests/servings.test.mjs  Servings picker (2 / 4 / 6) on food recipe pages:
// the amount parser and scaler in _system/web/servings.js, and the markup site_render.py emits for it. No network.
import test from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseNum, fraction, formatAmount, scaleText, baseServes, optionsFor, pickInitial, OPTIONS } from "../web/servings.js";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const py = (code) => execFileSync("python3", ["-c", `import sys, json; sys.path.insert(0, "_system/scripts"); import site_render\n${code}`], { encoding: "utf8", cwd: root });
const S = (t, f, o) => scaleText(t, f, o);

test("parseNum: whole, decimal, fraction, mixed, unicode", () => {
  assert.equal(parseNum("2"), 2);
  assert.equal(parseNum("1.5"), 1.5);
  assert.equal(parseNum(".5"), 0.5);
  assert.equal(parseNum("3/4"), 0.75);
  assert.equal(parseNum("1 1/2"), 1.5);
  assert.equal(parseNum("½"), 0.5);
  assert.equal(parseNum("1½"), 1.5);
  assert.equal(parseNum("1 ¼"), 1.25);
  assert.ok(Math.abs(parseNum("⅓") - 1 / 3) < 1e-9);
  assert.ok(Number.isNaN(parseNum("a few")));
  assert.ok(Number.isNaN(parseNum("1/0")));
});

test("fraction and formatAmount: friendly numbers, never 1.33", () => {
  assert.equal(fraction(1.5), "1 1/2");
  assert.equal(fraction(4 / 3), "1 1/3");
  assert.equal(fraction(0.625), "5/8");
  assert.equal(fraction(2), "2");
  assert.equal(formatAmount(4 / 3, "volume"), "1 1/3");
  assert.equal(formatAmount(0.05, "volume"), "1/8");
  assert.equal(formatAmount(13.3, "volume"), "13 1/2");
  assert.equal(formatAmount(93.33, "metric"), "93");
  assert.equal(formatAmount(466.7, "metric"), "465");
  assert.equal(formatAmount(0.6, "metric-big"), "0.6");
  assert.equal(formatAmount(4 / 3, "egg"), "1");
  assert.equal(formatAmount(1 / 3, "egg"), "1");
  assert.equal(formatAmount(2.5, "clove"), "3");
  assert.equal(formatAmount(1 / 3, "tsp"), "3/8");
  assert.equal(formatAmount(2 / 3, "count"), "2/3");
  assert.equal(formatAmount(0.1, "count"), "1/4");
  for (const f of [1 / 3, 2 / 3, 4 / 3, 0.5, 2, 3]) for (const k of ["volume", "count", "egg", "clove", "metric", "tsp"])
    assert.doesNotMatch(formatAmount(1.37 * f, k), /\.\d{2}/, `${k} ${f}`);
});

test("factor 1 leaves every line exactly as written", () => {
  for (const t of ["1 (28 oz) can tomatoes", "salt, to taste", "2 to 3 lb chuck", "onion (1, diced)"]) assert.equal(S(t, 1), t);
});

test("ingredient lines: volume, weight, metric, counts", () => {
  assert.equal(S("2 lb bone-in beef shanks", 2 / 6), "2/3 lb bone-in beef shanks");
  assert.equal(S("1 1/2 cups stock", 4 / 3), "2 cups stock");
  assert.equal(S("1½ cups rice", 2), "3 cups rice");
  assert.equal(S("¾ cup water", 4 / 6), "1/2 cup water");
  assert.equal(S("1/3 cup soy", 2), "2/3 cup soy");
  assert.equal(S("1 tbsp unsalted butter", 4 / 3), "1 1/3 tbsp unsalted butter");
  assert.equal(S("1.8 kg beef", 2 / 6), "0.6 kg beef");
  assert.equal(S("140 g flour", 4 / 6), "93 g flour");
  assert.equal(S("1 cup all-purpose flour (5 ounces; 140 g)", 2 / 6), "1/3 cup all-purpose flour (1 2/3 ounces; 47 g)");
  assert.equal(S("1 large yellow onion, minced (12 oz)", 4 / 6), "2/3 large yellow onion, minced (8 oz)");
  assert.equal(S("1-1/2 cups milk", 2), "3 cups milk");
});

test("small cup and tablespoon amounts step down a unit", () => {
  assert.equal(S("1/4 cup extra-virgin olive oil", 4 / 6), "2 2/3 tbsp extra-virgin olive oil");
  assert.equal(S("granulated sugar (1/4 cup)", 1 / 6), "granulated sugar (2 tsp)");
  assert.equal(S("coconut oil (1 tbsp)", 1 / 2), "coconut oil (1 1/2 tsp)");
  assert.equal(S("1 tsp brown sugar", 1 / 3), "3/8 tsp brown sugar");
});

test("ranges scale both ends and keep their separator", () => {
  assert.equal(S("6–8 chicken thighs", 1 / 2), "3–4 chicken thighs");
  assert.equal(S("1/2-1 tsp chili flakes", 2), "1-2 tsp chili flakes");
  assert.equal(S("3 to 4 tablespoons oil", 2), "6 to 8 tablespoons oil");
  assert.equal(S("garlic (3–4 cloves)", 1 / 2), "garlic (2 cloves)");
});

test("eggs, cloves and leaves round to whole, eggs say so", () => {
  assert.equal(S("2 large eggs", 4 / 6), "1 large egg (rounded from 1 1/3)");
  assert.equal(S("4 large eggs", 1 / 2), "2 large eggs");
  assert.equal(S("Egg yolks (2, beaten)", 2 / 3), "Egg yolks (1, beaten) (rounded from 1 1/3)");
  assert.equal(S("3 medium cloves garlic, minced", 2 / 6), "1 medium clove garlic, minced");
  assert.equal(S("2 bay leaves", 2 / 3), "1 bay leaf");
  assert.equal(S("1 bay leaf", 2), "2 bay leaves");
  assert.doesNotMatch(S("1 egg", 4 / 3), /1\.3|1 1\/3 egg/);
});

test("name (amount) lines and 'of' amounts", () => {
  assert.equal(S("onion (1, diced)", 2), "onion (2, diced)");
  assert.equal(S("garlic (2 cloves)", 2), "garlic (4 cloves)");
  assert.equal(S("zest of 1 lemon, finely minced", 2), "zest of 2 lemons, finely minced");
  assert.equal(S("eggs (1 per bowl, jammy)", 2), "eggs (1 per bowl, jammy)");
});

test("sizes, temperatures, times and can sizes never change", () => {
  assert.equal(S("2 lb chuck roast, cut into 2 to 3 inch chunks", 2), "4 lb chuck roast, cut into 2 to 3 inch chunks");
  assert.equal(S("1 (28 oz) can peeled whole tomatoes", 2), "2 (28 oz) cans peeled whole tomatoes");
  assert.equal(S("1 (14.5-ounce) can diced tomatoes", 2), "2 (14.5-ounce) cans diced tomatoes");
  assert.equal(S("14.5 oz can diced tomatoes", 2), "14.5 oz can diced tomatoes");
  assert.equal(S("1-inch piece ginger", 2), "1-inch piece ginger");
  assert.equal(S('4" piece ginger', 2), '4" piece ginger');
  assert.equal(S("6 (1- to 1 1/2-inch-thick) pieces osso buco (about 4 pounds; 1.8 kg total)", 4 / 6),
    "4 (1- to 1 1/2-inch-thick) pieces osso buco (about 2 2/3 pounds; 1.2 kg total)");
  assert.equal(S("chicken broth (2 cans, 10½ ounces each)", 1 / 2, { mode: "step" }), "chicken broth (1 can, 10½ ounces each)");
});

test("unquantified items stay as written", () => {
  for (const t of ["salt", "balsamic or red wine vinegar, to taste", "Pinch of salt", "a few sprigs fresh thyme", "Kosher salt and freshly ground black pepper"])
    assert.equal(S(t, 2), t);
});

test("steps: only amounts in parentheses scale; times, temps and metric twins stay", () => {
  const step = "Add the flour (1 cup) and the onion (1 large, 12 oz, minced). Cook about 4 minutes per side at 325°F (165°C), about 1 1/2 hours (2 to 3 inch).";
  assert.equal(S(step, 2, { mode: "step" }),
    "Add the flour (2 cups) and the onion (2 large, 24 oz, minced). Cook about 4 minutes per side at 325°F (165°C), about 1 1/2 hours (2 to 3 inch).");
  assert.equal(S("stir in 1 to 2 teaspoons (5 to 10ml) gremolata", 2, { mode: "step" }), "stir in 1 to 2 teaspoons (5 to 10ml) gremolata");
  assert.equal(S("Rest (10 min) and serve.", 2, { mode: "step" }), "Rest (10 min) and serve.");
  assert.equal(S("Add the eggs (1 per bowl).", 2, { mode: "step" }), "Add the eggs (1 per bowl).");
});

test("serves and options: 2/4/6 plus the recipe's own yield, saved choice per recipe", () => {
  assert.deepEqual(OPTIONS, [2, 4, 6]);
  assert.equal(baseServes("6"), 6);
  assert.equal(baseServes(4), 4);
  assert.equal(baseServes("4-6"), 4);
  assert.equal(baseServes(""), 0);
  assert.equal(baseServes("(amount not given)"), 0);
  assert.equal(baseServes(undefined), 0);
  assert.deepEqual(optionsFor(6), [2, 4, 6]);
  assert.deepEqual(optionsFor(3), [2, 3, 4, 6]);
  assert.deepEqual(optionsFor(12), [2, 4, 6, 12]);
  assert.equal(pickInitial(6, null), 6);
  assert.equal(pickInitial(6, "2"), 2);
  assert.equal(pickInitial(12, "12"), 12);
  assert.equal(pickInitial(6, "8"), 6);     // stale or junk value falls back to the recipe's yield
  assert.equal(pickInitial(6, "abc"), 6);
});

test("markup: picker on food with a yield only; built JS has no exports; pages load /servings.js", () => {
  const out = JSON.parse(py(`
food = {"slug": "osso-buco", "type": "main", "serves": "6"}
print(json.dumps({
  "food": site_render.srv_box(food),
  "range": site_render.srv_box({**food, "serves": "4-6"}),
  "drink": site_render.srv_box({"slug": "cardinale", "type": "cocktail", "serves": "1"}),
  "none": site_render.srv_box({**food, "serves": ""}),
  "na": site_render.srv_box({**food, "serves": "(amount not given)"}),
}))`));
  assert.match(out.food, /class=srv data-serves="6" data-slug="osso-buco" hidden/);
  assert.match(out.food, /role=radiogroup/);
  assert.match(out.range, /data-serves="4"/);
  assert.equal(out.drink, "");
  assert.equal(out.none, "");
  assert.equal(out.na, "");
  const src = readFileSync(path.join(root, "_system/scripts/site_render.py"), "utf8");
  assert.match(src, /data-scale=ing/);
  assert.match(src, /data-scale=step/);
  assert.ok((src.match(/<script src="\/servings\.js" defer><\/script>/g) || []).length >= 2, "home page and /r/ pages");
  const js = readFileSync(path.join(root, "_system/web/servings.js"), "utf8");
  const built = js.replace(/^export /gm, "");
  assert.doesNotThrow(() => new Function(built));
  assert.match(js, /localStorage/);
  assert.match(js, /"srv:" \+ slug/);
});
