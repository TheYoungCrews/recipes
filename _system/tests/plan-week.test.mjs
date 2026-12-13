// node --test _system/tests/plan-week.test.mjs  /plan/ "Plan the week": ingredient matching (plan_week.py via python3)
// and the grouping, To buy, nudge and Save diff helpers (_system/web/plan-week.js). No network.
import test from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { missing, groupFor, groupRecipes, toBuy, shared, overlap, nudge, matchesFilter, daysBetween, isMeal, isOn, weekPicks, makeToggler } from "../web/plan-week.js";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const py = (code) => JSON.parse(execFileSync("python3", ["-c", `import sys, json; sys.path.insert(0, "_system/scripts"); import plan_week as P\n${code}`], { encoding: "utf8", cwd: root }));

test("matching: descriptor words, plurals, aliases and 'or' are covered; look-alikes are not", () => {
  const got = py(`
inv = ["yellow onions", "osso buco beef shanks", "lemons", "Greek yogurt", "chicken broth or dry white wine", "coconut milk", "ginger beer", "kodiak cakes protein power cakes mix", "eggs"]
q = ["onion", "red onion", "beef shank", "lemon juice", "orange peel", "chicken stock", "dry white wine", "milk", "beer", "kodiak cakes protein power", "egg yolk", "sour cream", "carrot"]
print(json.dumps({n: P.covered(n, inv) for n in q}))`);
  assert.deepEqual(got.onion, ["yellow onions"]);
  assert.deepEqual(got["red onion"], []);     // a different onion; the onion staple covers it in real data
  assert.deepEqual(got["beef shank"], ["osso buco beef shanks"]);
  assert.deepEqual(got["lemon juice"], ["lemons"]);
  assert.deepEqual(got["chicken stock"], ["chicken broth or dry white wine"]);
  assert.deepEqual(got["dry white wine"], ["chicken broth or dry white wine"]);
  assert.deepEqual(got["kodiak cakes protein power"], ["kodiak cakes protein power cakes mix"]);
  assert.deepEqual(got["egg yolk"], ["eggs"]);
  assert.deepEqual(got["sour cream"], ["Greek yogurt"]);   // kitchen/grocery-names.md buys Greek yogurt for sour cream
  assert.deepEqual(got.milk, []);       // coconut milk is not milk
  assert.deepEqual(got.beer, []);       // ginger beer is not beer
  assert.deepEqual(got["orange peel"], []);
  assert.deepEqual(got.carrot, []);
});

test("matching: miso paste covers white/red/yellow miso; a named type does not cover a different type", () => {
  const got = py(`
inv = ["miso paste", "white miso", "red wine vinegar", "sablefish"]
q = ["white miso", "red miso", "yellow miso", "miso", "miso paste", "shiro miso", "sablefish / black cod"]
print(json.dumps({n: P.covered(n, inv) for n in q}))`);
  assert.deepEqual(got["white miso"], ["miso paste", "white miso"]);
  assert.deepEqual(got["shiro miso"], ["miso paste", "white miso"]);
  assert.deepEqual(got["miso"], ["miso paste", "white miso"]);
  assert.deepEqual(got["miso paste"], ["miso paste", "white miso"]);
  assert.deepEqual(got["yellow miso"], ["miso paste"]);
  assert.deepEqual(got["red miso"], ["miso paste"]);   // generic paste covers it; "white miso" is a different type
  assert.deepEqual(got["sablefish / black cod"], ["sablefish"]);
  const typed = py(`print(json.dumps({n: P.covered(n, ["white miso", "red wine vinegar"]) for n in ["red miso", "white miso", "miso paste"]}))`);
  assert.deepEqual(typed["red miso"], []);             // specifically white miso is not red miso
  assert.deepEqual(typed["white miso"], ["white miso"]);
  assert.deepEqual(typed["miso paste"], ["white miso"]);
});

test("matching: bar bottles cover branded spirits only with tail matching", () => {
  const got = py(`print(json.dumps([P.covered("jam jam gin", ["gin"], tail=True), P.covered("jam jam gin", ["gin"]), P.covered("orange bitters", ["orange"], tail=False)]))`);
  assert.deepEqual(got, [["gin"], [], []]);
});

test("classify: staples are ignored, inventory hits carry the exact inventory name, the rest is missing", () => {
  const got = py(`
needs, st = P.classify(["kosher salt", "olive oil", "fresh rosemary", "water", "chuck roast", "carrots"], ["salt", "olive oil", "fresh rosemary"], ["chuck roast"], [])
print(json.dumps({"needs": needs, "staples": st}))`);
  assert.deepEqual(got.staples, ["kosher salt", "olive oil", "fresh rosemary"]);
  assert.deepEqual(got.needs.map(x => [x.n, x.inv, x.bar]), [["water", [], false], ["chuck roast", ["chuck roast"], false], ["carrots", [], false]]);
  assert.equal(got.needs[2].short, "Carrots");
});

test("ingredient_names: drops headings, amounts, optional add-ins and garnish words; reads block lists", () => {
  const got = py(`print(json.dumps([
    P.ingredient_names({"ingredients": ["onion", "## toppings", "scant ½ teaspoon black", "hard-boiled eggs (optional)", "orange peel garnish", "dash orange bitters", "water", "Onion"]}),
    P.ingredient_names({"ingredients": ""}, "ingredients:\\n- pork belly\\n- rock sugar\\nserves: 4\\n")]))`);
  assert.deepEqual(got, [["onion", "orange peel", "orange bitters"], ["pork belly", "rock sugar"]]);
});

test("inventory names match what POST /api/inventory remove expects (one trailing parenthetical dropped)", () => {
  const got = py(`
import tempfile, pathlib
f = pathlib.Path(tempfile.mkdtemp()) / "inventory.md"
f.write_text("# Inventory\\n\\n## Fridge\\n- butter (Kerrygold)\\n- picanha steaks (2, for Friday)\\n- salsa | spicy\\n")
print(json.dumps(P.inv_items(f)))`);
  assert.deepEqual(got.map(i => [i.name, i.section]), [["butter", "Fridge"], ["picanha steaks", "Fridge"], ["salsa", "Fridge"]]);
  assert.equal(got[1].line, "picanha steaks (2, for Friday)");
});

test("staples come from kitchen/staples.md with notes dropped (ice included)", () => {
  const st = py(`print(json.dumps(P.staples()))`);
  assert.ok(st.includes("salt") && st.includes("olive oil") && st.includes("fresh rosemary") && st.includes("ice"));
  assert.ok(!st.some(s => s.includes("(")));
});

const R = (slug, needs, extra = {}) => ({ slug, title: slug, kind: "food", status: "made", tags: [], rating: "", last_made: "", time: 30, needs, ...extra });
const have = n => ({ n, short: n[0].toUpperCase() + n.slice(1), inv: [n], bar: false });
const need = n => ({ n, short: n[0].toUpperCase() + n.slice(1), inv: [], bar: false });

test("missing and groups: 0 ready, 1 to 3 near, 4+ rest; used-up inventory turns into missing", () => {
  const r = R("a", [have("chuck roast"), need("carrots"), need("celery")]);
  assert.deepEqual(missing(r), ["Carrots", "Celery"]);
  assert.deepEqual(missing(r, new Set(["chuck roast"])), ["Chuck roast", "Carrots", "Celery"]);
  assert.deepEqual([0, 1, 3, 4].map(groupFor), ["ready", "near", "near", "rest"]);
  const bar = R("b", [{ n: "gin", short: "Gin", inv: [], bar: true }]);
  assert.deepEqual(missing(bar), []);
  const two = R("c", [{ n: "lemon", short: "Lemon", inv: ["lemons", "lemon juice"], bar: false }]);
  assert.deepEqual(missing(two, new Set(["lemons"])), []);           // still have lemon juice
  assert.deepEqual(missing(two, new Set(["lemons", "lemon juice"])), ["Lemon"]);
});

test("groupRecipes leaves cocktails out, sorts nudges and favorites up, and filters", () => {
  const rs = [
    R("drink", [], { kind: "drink" }),
    R("plain", []),
    R("fav", [], { status: "favorite" }),
    R("old-five", [], { rating: "5", last_made: "2026-09-01" }),
    R("near", [need("x")]),
    R("rest", [need("a"), need("b"), need("c"), need("d")]),
  ];
  const g = groupRecipes(rs, { today: "2026-11-29" });
  assert.deepEqual(g.ready.map(x => x.r.slug), ["old-five", "fav", "plain"]);
  assert.deepEqual(g.near.map(x => x.r.slug), ["near"]);
  assert.deepEqual(g.rest.map(x => x.r.slug), ["rest"]);
  for (const f of ["all", "food", "drink", "favorite", "to-try", "quick"]) {
    const gf = groupRecipes(rs, { today: "2026-11-29", filter: f });
    assert.ok(![...gf.ready, ...gf.near, ...gf.rest].some(x => x.r.kind === "drink"), f);
  }
  assert.ok(isMeal(R("m", [])) && !isMeal(R("d", [], { kind: "drink" })) && !isMeal(undefined));
  assert.ok(matchesFilter(R("q", [], { time: 45 }), "quick"));
  assert.ok(!matchesFilter(R("q", [], { time: 90 }), "quick"));
  assert.ok(matchesFilter(R("q", [], { time: null, tags: ["weeknight-30"] }), "quick"));
  assert.ok(!matchesFilter(R("q", [], { kind: "drink", time: 5 }), "quick"));
});

test("nudge: rated 4+ and not made in 4 weeks", () => {
  assert.equal(daysBetween("2026-11-01", "2026-11-29"), 28);
  assert.equal(nudge({ rating: "5", last_made: "2026-11-01" }, "2026-11-29"), "Rated 5, last made 4 weeks ago");
  assert.equal(nudge({ rating: "5", last_made: "2026-11-20" }, "2026-11-29"), "");
  assert.equal(nudge({ rating: "3.5", last_made: "2026-01-01" }, "2026-11-29"), "");
  assert.equal(nudge({ rating: "4.5", last_made: "2026-06-01" }, "2026-11-29"), "Rated 4.5, last made 6 months ago");
  assert.equal(nudge({ rating: "", last_made: "" }, "2026-11-29"), "");
});

test("toBuy stacks missing items across picks, deduped, most shared first; shared and overlap", () => {
  const rs = [R("tacos", [need("cilantro"), need("tortillas")]), R("curry", [need("cilantro"), have("rice")]), R("salsa", [{ n: "fresh cilantro", short: "Cilantro", inv: [], bar: false }, need("limes")])];
  const list = toBuy(["tacos", "curry", "salsa", "unknown"], rs);
  assert.deepEqual(list.map(x => [x.name, x.slugs.length]), [["Cilantro", 3], ["Limes", 1], ["Tortillas", 1]]);
  assert.deepEqual(shared(list), ["Cilantro covers 3 picks"]);
  assert.deepEqual(overlap(R("pico", [need("cilantro"), need("onion")]), list), ["Cilantro"]);
  assert.deepEqual(toBuy([], rs), []);
});

test("tap-to-save: one request per tap, never a full-list remove, rollback on failure", async () => {
  const sent = []; let fail = false;
  const post = body => { sent.push(body); return Promise.resolve(fail ? { ok: false, status: 502, j: { error: "Couldn't save the plan. Try again in a minute." } }
    : { ok: true, status: 200, j: { week: "2026-W51", changed: true, plan: { recipes: body.action === "add" ? ["anna-pick", body.slug] : ["anna-pick"], extras: [] } } }); };
  const errs = []; const T = makeToggler({ post, onError: (s, want, x) => errs.push([s, want, x.status]) });
  // This phone loaded an old plan; Anna has since added anna-pick on her phone. Tapping soup only ever sends soup.
  T.load({ week: "2026-W51", recipes: ["old"], extras: [] });
  const p = T.toggle("soup");
  assert.equal(isOn("soup", T.plan, T.pending), true);              // optimistic
  await p;
  assert.deepEqual(sent, [{ slug: "soup", action: "add", week: "2026-W51" }]);
  assert.equal(T.pending.size, 0);
  assert.deepEqual(T.plan.recipes, ["anna-pick", "soup"]);          // server state, including Anna's pick
  fail = true;
  await T.toggle("stew");
  assert.equal(isOn("stew", T.plan, T.pending), false);              // rolled back
  assert.deepEqual(errs, [["stew", true, 502]]);
  assert.ok(sent.every(b => b.slug === "soup" || b.slug === "stew"));  // nothing else was ever removed
});
test("tap-to-save: quick double tap ends in the last state; a stale refresh can't undo a fresh tap", async () => {
  let release; const gate = new Promise(r => { release = r; }); const sent = [];
  let server = { week: "2026-W51", recipes: [], extras: [] };
  const post = body => { sent.push(body.action); return gate.then(() => {
    server = { ...server, recipes: body.action === "add" ? [...server.recipes, body.slug] : server.recipes.filter(s => s !== body.slug) };
    return { ok: true, status: 200, j: { week: "2026-W51", changed: true, plan: server } }; }); };
  // Serialize like the page does
  let q = Promise.resolve(); const serial = b => { const p = q.then(() => post(b)); q = p.catch(() => {}); return p; };
  const T = makeToggler({ post: serial });
  T.load(server);
  const st = T.stamp();
  const a = T.toggle("soup"), b = T.toggle("soup");
  assert.equal(isOn("soup", T.plan, T.pending), false);
  assert.equal(T.refresh({ week: "2026-W51", recipes: ["soup"], extras: [] }, st), false);   // in flight: ignored
  release(); await a; await b;
  assert.deepEqual(sent, ["add", "remove"]);
  assert.equal(isOn("soup", T.plan, T.pending), false);
  assert.equal(T.refresh({ week: "2026-W51", recipes: ["soup"], extras: [] }, st), false);   // started before the taps: ignored
  assert.equal(T.refresh({ week: "2026-W51", recipes: ["pie"], extras: [] }, T.stamp()), true);
  assert.deepEqual(weekPicks(T.plan, T.pending, [R("pie", []), R("soup", [])]), ["pie"]);
});

test("Plan the week never shows cocktails, and never touches drinks already on the week", () => {
  const rs = [R("soup", []), R("bread", []), R("nog", [], { kind: "drink" }), R("plane", [], { kind: "drink" })];
  const plan = { recipes: ["soup"], extras: ["nog"] };
  assert.deepEqual(weekPicks(plan, new Map(), rs), ["soup"]);
  assert.deepEqual(weekPicks(plan, new Map([["bread", true], ["plane", true]]), rs), ["soup", "bread"]);
  const render = readFileSync(path.join(root, "_system/scripts/site_render.py"), "utf8");
  const page = render.slice(render.indexOf("def plan_page"), render.indexOf("# ---- /follow"));
  assert.doesNotMatch(page, /"drink"|Cocktails"\)|and drinks/);
  assert.match(page, /chips = \[\("all", "All"\), \("quick", "Quick weeknight"\), \("favorite", "Favorites"\), \("to-try", "To try"\)\]/);
  const js = readFileSync(path.join(root, "_system/web/plan-week.js"), "utf8");
  assert.match(js, /filter\(s => meals\.has\(s\) && isOn\(s, plan, pending\)\)/);
});


test("/plan/ page: header link, same /api/plan and /api/inventory endpoints, tap-to-save, live refresh, no em dashes", () => {
  const render = readFileSync(path.join(root, "_system/scripts/site_render.py"), "utf8");
  const js = readFileSync(path.join(root, "_system/web/plan-week.js"), "utf8");
  assert.match(render, /href="\/plan\/">plan the week<\/a>/);
  assert.match(js, /post: body => post\("\/api\/plan", body\)/);
  assert.match(js, /post\("\/api\/inventory", \{ action: undo \? "add" : "remove", items: \[name\] \}\)/);
  assert.doesNotMatch(js, /localStorage\.setItem\("planDraft|store\("planDraft|planDiff/);
  assert.match(js, /setInterval\(\(\) => refreshNow\(false\), POLL_MS\)/);
  assert.match(js, /visibilitychange/);
  const page = render.slice(render.indexOf("def plan_page"), render.indexOf("# ---- /follow"));
  assert.match(page, /\{PAGE_CSS\}/);
  assert.match(page, /<h2>To buy<\/h2>/);
  assert.doesNotMatch(page, /id=save|Save to the week/);
  for (const s of [js, page, readFileSync(path.join(root, "_system/scripts/plan_week.py"), "utf8")]) assert.doesNotMatch(s, /—/);
});
