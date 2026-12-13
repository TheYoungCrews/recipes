// node --test _system/tests/week-live.test.mjs  Live /week/: the browser grocery list (_system/web/week-live.js) must match
// groceries.py build() and site_render.week_body() exactly, so a redraw never changes what the list says. Runs python3; no network.
import test from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildWeek, weekBody, weekSpan, parseLine, key, matches, section, shortName } from "../web/week-live.js";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const py = (code) => JSON.parse(execFileSync("python3", ["-c", "import sys, json, pathlib, datetime\nsys.path.insert(0, '_system/scripts')\nimport groceries as G, site_render as R\n" + code], { encoding: "utf8", cwd: root, maxBuffer: 64 << 20 }));

// Every recipe in the book, as dinners and as extras, with a few on_hand and add lines: covers parsing, merging, staples,
// inventory and short names across the real data.
const fixture = py(String.raw`
rs = G.load_recipes(); slugs = sorted(rs)
food = [s for s in slugs if rs[s][0].get("type") not in ("cocktail", "mocktail")]
drinks = [s for s in slugs if s not in food]
plans = [
  {"week": "2026-W60", "starts": "2026-12-14", "serves": "2", "recipes": food, "nights": ["any"] * len(food), "extras": drinks, "on_hand": ["chicken stock", "ginger", "lemons", "picanha", "cremini mushrooms"], "add": ["3 large yellow onions", "1 lb cremini mushrooms", "sourdough"]},
  {"week": "2026-W61", "starts": "2026-12-21", "serves": "2", "recipes": food[::3], "nights": ["mon", "tue"] + ["any"] * (len(food[::3]) - 2), "extras": food[1::3][::2], "on_hand": [], "add": []},
  {"week": "2026-W62", "starts": "2026-12-28", "serves": "4", "recipes": [], "nights": [], "extras": [], "on_hand": [], "add": []},
]
for f, fm, body in G.plans():
  plans.append({**{k: fm.get(k) or [] for k in ("recipes", "nights", "extras", "on_hand", "add")}, "week": fm["week"], "starts": fm["starts"], "serves": fm.get("serves", "2"), "note": body.strip()})
out = []
for p in plans:
  fm = {k: v for k, v in p.items() if k != "note"}
  g = G.build((G.ROOT / "plans" / (p["week"] + ".md"), fm, p.get("note", "")))
  g["detail"] = [{k: v for k, v in i.items()} for i in g["detail"]]
  out.append({"plan": p, "g": g})
data = R.week_data([], G.ROOT)
print(json.dumps({"cases": out, "data": data}, ensure_ascii=False))
`);

test("grocery list: week-live.js matches groceries.py on every recipe and every plan file", () => {
  assert.ok(fixture.cases.length >= 4);
  for (const c of fixture.cases) {
    const g = buildWeek(c.plan, fixture.data);
    const want = { ...c.g }; delete want.exists; const got = { ...g }; delete got.exists;
    assert.deepEqual(got, want, c.plan.week);
  }
});

test("markup: week-live.js renders the same dinners and grocery list HTML as site_render.week_body", () => {
  const live = py("rs = G.load_recipes(); print(json.dumps([{'slug': s, 'title': fm.get('title', s), 'serves': fm.get('serves', ''), 'time_minutes': fm.get('time_minutes', ''), 'status': fm.get('status', ''), 'rating': fm.get('rating', ''), 'cooks': fm.get('cooks', '')} for s, (fm, b) in rs.items()]))");
  const facts = JSON.parse(execFileSync("python3", ["-c", "import sys, json\nsys.path.insert(0, '_system/scripts')\nimport site_render as R\nprint(json.dumps(R.week_facts(json.load(sys.stdin))))"], { encoding: "utf8", cwd: root, input: JSON.stringify(live) }));
  for (const c of fixture.cases.slice(0, 4)) {
    const html = JSON.parse(execFileSync("python3", ["-c", "import sys, json\nsys.path.insert(0, '_system/scripts')\nimport site_render as R\nd = json.load(sys.stdin)\nprint(json.dumps(R.week_body(d['g'], d['facts'])))"],
      { encoding: "utf8", cwd: root, input: JSON.stringify({ g: c.g, facts }), maxBuffer: 64 << 20 }));
    assert.equal(weekBody(buildWeek(c.plan, fixture.data), facts), html, c.plan.week);
  }
  assert.equal(weekSpan("2026-12-07"), "Dec 7 to 13");
  assert.equal(weekSpan("2026-11-30"), "Nov 30 to Dec 6");
  assert.equal(weekSpan("2026-12-28"), "Dec 28 to Jan 3");
});

test("helpers agree with groceries.py on tricky lines (unicode words, fractions, ranges, pieces)", () => {
  const lines = ["1½ cups dry red wine", "2 to 3 jalapeños, minced", "crème fraîche (optional)", "4\" piece ginger", "1 (14 oz) can coconut milk",
    "chicken thighs (1.5 lb boneless)", "Optional: 1 tbsp purée", "3 scallions, thinly sliced", "½ tsp kosher salt", "2 lbs Yukon Gold potatoes", "8 oz Gruyère, grated"];
  const want = py("print(json.dumps([[G.parse_line(x)['name'], G.key(G.parse_line(x)['name']), G.section(G.parse_line(x)['name']), G.short_name(G.parse_line(x)['name'], names={})] for x in " + JSON.stringify(lines) + "]))");
  assert.deepEqual(lines.map(x => { const n = parseLine(x).name; return [n, key(n), section(n), shortName(n, null, {})]; }), want);
  const pairs = [["fresh thyme", "thyme"], ["coconut milk", "whole milk"], ["Yukon Gold potatoes", "gold potatoes"], ["jalapeño", "jalapeno"], ["chili crunch", "chili crisp"]];
  assert.deepEqual(pairs.map(([a, b]) => matches(a, b)), py("print(json.dumps([G.matches(a, b) for a, b in " + JSON.stringify(pairs) + "]))"));
});

test("/week/ page: live region, scripts in order, and revalidating cache headers", () => {
  const html = readFileSync(path.join(root, "site/week/index.html"), "utf8");
  assert.match(html, /<div id=wklive data-week="\d{4}-W\d{2}">/);
  assert.ok(html.indexOf("/week-live.js") > 0 && html.indexOf("/week-live.js") < html.indexOf("/week-btn.js"));
  const hdr = readFileSync(path.join(root, "site/_headers"), "utf8");
  assert.match(hdr, /\/week\/\*\n  Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(hdr, /\/week\.json\n  Cache-Control: public, max-age=0, must-revalidate/);
  assert.doesNotMatch(hdr, /\/week[^\n]*\n  Cache-Control: public, max-age=300/);
  const js = readFileSync(path.join(root, "_system/web/week-live.js"), "utf8");
  assert.match(js, /kitchen:plan/); assert.match(js, /\/plan\.json/);
  for (const f of ["_system/web/week-live.js", "_system/web/week-btn.js", "_system/web/plan-week.js"]) assert.doesNotMatch(readFileSync(path.join(root, f), "utf8"), /—/, f);
});
