// node --test _system/tests/  Weekly plan helpers + /api/plan with mocked GitHub. Fake keys only; no network.
import test from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { isoWeek, mondayOf, pickWeek, editPlan, readPlan, newPlan, editHave } from "../../functions/_lib/plan.js";
import { commitPlanEdit } from "../../functions/_lib/github.js";
import { onRequestPost, onRequestGet } from "../../functions/api/plan.js";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const py = (code) => execFileSync("python3", ["-c", `import sys, json, tempfile, pathlib\nsys.path.insert(0, "_system/scripts")\nimport site_render\n${code}`], { encoding: "utf8", cwd: root });

test("iso weeks", () => {
  assert.deepEqual(isoWeek("2026-11-04"), { week: "2026-W45", starts: "2026-11-02" });
  assert.deepEqual(isoWeek("2027-01-01"), { week: "2026-W53", starts: "2026-12-28" });
  assert.equal(mondayOf("2026-W45"), "2026-11-02");
  assert.equal(mondayOf("2026-W01"), "2025-12-29");
});
test("pick week", () => {
  assert.deepEqual(pickWeek(["README.md", "2026-W44.md", "2026-W45.md"], "2026-11-03"), { week: "2026-W45", starts: "2026-11-02", exists: true });
  assert.equal(pickWeek(["2026-W45.md"], "2026-11-01").week, "2026-W45");          // Sunday before: upcoming
  assert.deepEqual(pickWeek(["2026-W46.md"], "2026-11-15"), { week: "2026-W47", starts: "2026-11-16", exists: false }); // Sunday flips even when this week has a plan
  assert.deepEqual(pickWeek(["2026-W46.md", "2026-W47.md"], "2026-11-15"), { week: "2026-W47", starts: "2026-11-16", exists: true });
  assert.deepEqual(pickWeek(["2026-W40.md"], "2026-11-08"), { week: "2026-W46", starts: "2026-11-09", exists: false }); // Sunday: next week
  assert.deepEqual(pickWeek([], "2026-11-04"), { week: "2026-W45", starts: "2026-11-02", exists: false });
});
const PLAN = "---\nweek: 2026-W45\nstarts: 2026-11-02\nrecipes: [a, b]\nnights: [mon, wed]\nextras: [bread]\n---\nNote.\n";
test("edit plan", () => {
  let r = editPlan(PLAN, { action: "add", slug: "c" });
  assert.deepEqual(readPlan(r.md), { recipes: ["a", "b", "c"], nights: ["mon", "wed", "any"], extras: ["bread"], on_hand: [] });
  assert.ok(r.md.endsWith("---\nNote.\n"));
  r = editPlan(r.md, { action: "remove", slug: "a" });
  assert.deepEqual(readPlan(r.md), { recipes: ["b", "c"], nights: ["wed", "any"], extras: ["bread"], on_hand: [] });
  assert.equal(editPlan(PLAN, { action: "add", slug: "bread" }).changed, false);
  r = editPlan(PLAN, { action: "remove", slug: "bread" });
  assert.equal(r.as, "extra"); assert.deepEqual(readPlan(r.md).extras, []);
  r = editPlan(newPlan({ week: "2026-W46", starts: "2026-11-09" }), { action: "add", slug: "pie", as: "extra" });
  assert.deepEqual(readPlan(r.md), { recipes: [], nights: [], extras: ["pie"], on_hand: [] });
});

function fakeGit(files) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const p = url.replace("https://api.github.com/repos/o/r", ""), m = init.method || "GET";
    calls.push([m, p, init.body ? JSON.parse(init.body) : null]);
    const ok = b => new Response(JSON.stringify(b), { status: 200 });
    if (p.startsWith("/git/ref/")) return ok({ object: { sha: "h1" } });
    if (p.startsWith("/git/commits/")) return ok({ tree: { sha: "t0" } });
    if (p.startsWith("/contents/plans?")) return ok(Object.keys(files).filter(k => k.startsWith("plans/")).map(k => ({ name: k.slice(6) })));
    if (p.startsWith("/contents/")) { const f = p.slice(10).split("?")[0]; return files[f] != null ? ok({ content: Buffer.from(files[f]).toString("base64") }) : new Response("{}", { status: 404 }); }
    if (p === "/git/trees") return ok({ sha: "t1" });
    if (p === "/git/commits") return ok({ sha: "c1234567890" });
    if (p.startsWith("/git/refs/")) return ok({});
    return new Response("{}", { status: 500 });
  };
  return { fetchFn, calls };
}
test("commitPlanEdit: dinner vs extra by type, one path only", async () => {
  const g = fakeGit({ "plans/2026-W45.md": PLAN, "recipes/soup.md": "---\ntype: soup-bowl\n---\n", "recipes/loaf.md": "---\ntype: breakfast\n---\n" });
  const r = await commitPlanEdit({ token: "x", repo: "o/r", slug: "soup", action: "add", who: "anna", today: "2026-11-03", fetchFn: g.fetchFn });
  assert.equal(r.as, "dinner"); assert.equal(r.path, "plans/2026-W45.md");
  const tree = g.calls.find(c => c[1] === "/git/trees")[2].tree;
  assert.equal(tree.length, 1); assert.equal(tree[0].path, "plans/2026-W45.md");
  assert.match(g.calls.find(c => c[1] === "/git/commits")[2].message, /^plan: add soup to 2026-W45 \(anna via site\)$/);
  const r2 = await commitPlanEdit({ token: "x", repo: "o/r", slug: "loaf", action: "add", who: "anna", today: "2026-11-03", fetchFn: fakeGit({ "plans/2026-W45.md": PLAN, "recipes/loaf.md": "---\ntype: breakfast\n---\n" }).fetchFn });
  assert.equal(r2.as, "extra"); assert.deepEqual(r2.plan.extras, ["bread", "loaf"]);
  const r3 = await commitPlanEdit({ token: "x", repo: "o/r", slug: "aged-eggnog", action: "add", who: "crews", today: "2026-11-03", fetchFn: fakeGit({ "plans/2026-W45.md": PLAN, "cocktails/aged-eggnog.md": "---\ntype: cocktail\n---\n" }).fetchFn });
  assert.equal(r3.as, "extra"); assert.deepEqual(r3.plan.extras, ["bread", "aged-eggnog"]);
  assert.ok(!r3.plan.recipes.includes("aged-eggnog"));
  await assert.rejects(commitPlanEdit({ token: "x", repo: "o/r", slug: "nope", action: "add", who: "anna", today: "2026-11-03", fetchFn: g.fetchFn }), /unknown recipe/);
});
test("/api/plan needs auth", async () => {
  const env = { GITHUB_TOKEN: "x", RECIPE_API_KEYS: "anna=" + "a".repeat(32), SESSION_SECRET: "s".repeat(32) };
  const req = (h = {}) => new Request("https://x/api/plan", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ slug: "soup", action: "add" }) });
  assert.equal((await onRequestPost({ request: req(), env })).status, 401);
  assert.equal((await onRequestPost({ request: req({ authorization: "Bearer wrong" }), env })).status, 401);
  assert.equal((await onRequestGet({ request: new Request("https://x/api/plan"), env })).status, 401);
  const bad = new Request("https://x/api/plan", { method: "POST", headers: { authorization: "Bearer " + "a".repeat(32) }, body: JSON.stringify({ slug: "../x", action: "add" }) });
  assert.equal((await onRequestPost({ request: bad, env })).status, 400);
});

test("have / unhave edit on_hand", () => {
  const md = PLAN.replace("extras: [bread]\n", "extras: [bread]\non_hand: [picanha]\n");
  let r = editHave(md, { action: "have", item: " Chicken  Stock " });
  assert.deepEqual(readPlan(r.md).on_hand, ["picanha", "chicken stock"]);
  assert.equal(editHave(r.md, { action: "have", item: "chicken stock" }).changed, false);
  r = editHave(r.md, { action: "unhave", item: "picanha" });
  assert.deepEqual(readPlan(r.md).on_hand, ["chicken stock"]); assert.ok(r.md.endsWith("Note.\n"));
  assert.deepEqual(readPlan(editHave(PLAN, { action: "have", item: "thyme" }).md).on_hand, ["thyme"]);   // no on_hand line yet
  assert.throws(() => editHave(PLAN, { action: "have", item: "a, b" }), /bad item/);
});
test("have: rapid checks retry on a moved branch, nothing lost", async () => {
  // Branch moves under us twice (409/422 on the ref update): each retry re-reads the latest file.
  let file = PLAN, head = 1, fails = 2, pendingTree = null;
  const fetchFn = async (url, init = {}) => {
    const p = url.replace("https://api.github.com/repos/o/r", ""), m = init.method || "GET";
    const ok = b => new Response(JSON.stringify(b), { status: 200 });
    if (p.startsWith("/git/ref/")) return ok({ object: { sha: "h" + head } });
    if (p.startsWith("/git/commits/")) return ok({ tree: { sha: "t" } });
    if (p.startsWith("/contents/plans?")) return ok([{ name: "2026-W45.md" }]);
    if (p.startsWith("/contents/plans/2026-W45.md")) return ok({ content: Buffer.from(file).toString("base64") });
    if (p === "/git/trees") { pendingTree = JSON.parse(init.body).tree[0].content; return ok({ sha: "t1" }); }
    if (p === "/git/commits") return ok({ sha: "c" + head });
    if (p.startsWith("/git/refs/")) {
      if (fails-- > 0) { file = editHave(file, { action: "have", item: "other" + fails }).md; head++; return new Response("{}", { status: 422 }); }
      file = pendingTree; head++; return ok({});
    }
    if (p.startsWith("/contents/")) return new Response("{}", { status: 404 });
    return new Response("{}", { status: 500 });
  };
  const r = await commitPlanEdit({ token: "x", repo: "o/r", item: "thyme", action: "have", who: "crews", today: "2026-11-03", fetchFn });
  assert.equal(r.changed, true);
  assert.deepEqual(readPlan(file).on_hand, ["other1", "other0", "thyme"]);
  const r2 = await commitPlanEdit({ token: "x", repo: "o/r", item: "thyme", action: "unhave", who: "crews", today: "2026-11-03", fetchFn });
  assert.deepEqual(readPlan(file).on_hand, ["other1", "other0"]); assert.equal(r2.changed, true);
});
test("/api/plan have needs auth and a clean item", async () => {
  const env = { GITHUB_TOKEN: "x", RECIPE_API_KEYS: "anna=" + "a".repeat(32), SESSION_SECRET: "s".repeat(32) };
  const mk = (body, h = {}) => new Request("https://x/api/plan", { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
  assert.equal((await onRequestPost({ request: mk({ action: "have", item: "thyme" }), env })).status, 401);
  assert.equal((await onRequestPost({ request: mk({ action: "have", item: "x, [y]" }, { authorization: "Bearer " + "a".repeat(32) }), env })).status, 400);
});

test("What's Cooking dinners have a Remove control wired to /api/plan", () => {
  const js = readFileSync(path.join(root, "_system/web/week-btn.js"), "utf8");
  assert.match(js, /\[data-week-remove\]/);
  assert.match(js, /confirm\(/);
  assert.match(js, /action:\s*"remove"/);
  assert.match(js, /offerSignIn/);
  assert.match(js, /Sign in on a recipe page first/);

  const html = py(`
live = [{"slug": "pork-ramen", "title": "Pork Ramen", "type": "main", "status": "to-try", "serves": "2", "time_minutes": "30", "rating": "", "cooks": "0", "tags": [], "owner": "crews", "credit": "", "source": "", "source_url": "", "photo": "", "body": ""}]
g = {"week": "2026-W47", "starts": "2026-11-16", "serves": "2", "plan_file": "plans/2026-W47.md",
     "meals": [{"slug": "pork-ramen", "title": "Pork Ramen", "night": "Any night", "kind": "dinner"},
               {"slug": "pumpkin-pecan-bread", "title": "Pumpkin Pecan Bread", "night": "Anytime", "kind": "extra"}],
     "on_hand": [], "note": "", "sections": [], "optional": [], "staples_assumed": [], "have": [], "in_house": [], "detail": []}
out = pathlib.Path(tempfile.mkdtemp())
site_render.week_page(live, out, g)
print((out / "week" / "index.html").read_text())
`)
  assert.match(html, /data-week-remove/);
  assert.match(html, /data-week-slug="pork-ramen"/);
  assert.match(html, /data-title="Pork Ramen"/);
  assert.match(html, /data-week-slug="pumpkin-pecan-bread"/);
  assert.match(html, />Remove</);
  assert.match(html, /Sign in to edit this week/);
  assert.match(html, /<script src="\/cook\.js" defer><\/script>/);
  assert.match(html, /<script src="\/week-btn\.js" defer><\/script>/);
  assert.match(html, /\.rmweek/);
  assert.doesNotMatch(html, /class=wkbtn data-short/);
});

test("What's Cooking button shows on cocktail and mocktail pages, the /r/ list, and the home recipe view", () => {
  const drink = (type, slug, title) => ({
    title, slug, type, status: "to-try", owner: "crews", credit: "", source: "", source_url: "",
    time_minutes: "5", serves: "1", rating: "", cooks: "0", tags: [], photo: "",
    body: "A drink.\\n\\n## Original\\n\\n## Our version\\n- [ ] gin (2 oz)\\n\\n1. Stir with ice.\\n",
  });
  const cocktail = drink("cocktail", "aged-eggnog", "Aged Eggnog");
  const mocktail = drink("mocktail", "lime-and-soda", "Lime and Soda");
  const food = {
    title: "Soup", slug: "soup", type: "soup-bowl", status: "to-try", owner: "crews", credit: "",
    source: "", source_url: "", time_minutes: "30", serves: "2", rating: "", cooks: "0", tags: [], photo: "",
    body: "A soup.\\n\\n## Original\\n\\n## Our version\\n- [ ] onion\\n\\n1. Simmer.\\n",
  };
  const page = (r) => py(`print(site_render.recipe_page(${JSON.stringify(r)}, site_render.recipe_parts(${JSON.stringify(r)})))`);
  const view = (r) => py(`print(site_render.recipe_view(${JSON.stringify(r)}, []))`);
  for (const r of [cocktail, mocktail]) {
    const html = page(r);
    assert.match(html, new RegExp(`class=wkbtn data-week-slug="${r.slug}"`));
    assert.match(html, /\+ Add to What’s Cooking/);
    const home = view(r);
    assert.match(home, new RegExp(`class=wkbtn data-week-slug="${r.slug}"`));
    assert.match(home, /\+ Add to What’s Cooking/);
  }
  const list = py(`
out = pathlib.Path(tempfile.mkdtemp())
site_render.static_pages(${JSON.stringify([food, cocktail, mocktail])}, out)
print((out / "r" / "index.html").read_text())
`);
  assert.match(list, /data-week-slug="aged-eggnog"/);
  assert.match(list, /data-week-slug="lime-and-soda"/);
  assert.match(list, /data-week-slug="soup"/);
  assert.match(list, /class=wkbtn data-short/);
});

test("active week: /week/ (groceries.py) and /api/plan (pickWeek) always pick the same week, never last week's plan", () => {
  const days = ["2026-11-01", "2026-11-03", "2026-11-08", "2026-11-15", "2026-11-29", "2026-12-05", "2026-12-12", "2026-12-13", "2026-12-16", "2026-12-23", "2027-01-02"];
  const fileSets = [["2026-W45.md", "2026-W46.md"], ["2026-W49.md"], ["2026-W49.md", "2026-W51.md"], ["2026-W50.md"], []];
  for (const files of fileSets) {
    const got = JSON.parse(execFileSync("python3", ["-c", "import sys, json, datetime, pathlib, tempfile\nsys.path.insert(0, '_system/scripts')\nimport groceries as G\nd = pathlib.Path(tempfile.mkdtemp()); (d / 'plans').mkdir()\nfiles, days = json.load(sys.stdin)\nfor f in files: (d / 'plans' / f).write_text('---\\nweek: ' + f[:-3] + '\\nstarts: 2026-01-01\\nrecipes: []\\n---\\n')\nG.ROOT = d\nG.staples = lambda: []\nout = {}\nfor x in days:\n  pk = G.pick_week(datetime.date.fromisoformat(x)); g = G.build(today=datetime.date.fromisoformat(x), inv=[]); out[x] = [pk['week'], pk['starts'], pk['exists'], g['week'], g['exists'], len(g['meals'])]\nprint(json.dumps(out))"],
      { encoding: "utf8", cwd: root, input: JSON.stringify([files, days]) }));
    for (const d of days) {
      const js = pickWeek(files, d);
      assert.deepEqual(got[d].slice(0, 3), [js.week, js.starts, js.exists], files.join(",") + " " + d);
      assert.deepEqual(got[d].slice(3, 5), [js.week, js.exists]);
      if (!js.exists) assert.equal(got[d][5], 0);   // no file yet: an empty week, not the last plan
    }
  }
  // The Dec 12 bug: only W49 on disk, Saturday Dec 12. Both sides must say W50 (empty), not W49.
  assert.deepEqual(pickWeek(["2026-W49.md"], "2026-12-12"), { week: "2026-W50", starts: "2026-12-07", exists: false });
});

test("/api/plan with week: a stale page gets 409 and nothing is written; the right week saves", async () => {
  const g = fakeGit({ "plans/2026-W50.md": "---\nweek: 2026-W50\nstarts: 2026-12-07\nrecipes: [french-onion-chicken-pot-pie]\nnights: [any]\nextras: []\n---\n", "recipes/french-onion-chicken-pot-pie.md": "---\ntype: main\n---\n" });
  await assert.rejects(commitPlanEdit({ token: "x", repo: "o/r", slug: "french-onion-chicken-pot-pie", action: "remove", week: "2026-W49", who: "crews", today: "2026-12-12", fetchFn: g.fetchFn }),
    e => e.status === 409 && e.staleWeek && e.week === "2026-W50");
  assert.ok(!g.calls.some(c => c[0] !== "GET"));
  const r = await commitPlanEdit({ token: "x", repo: "o/r", slug: "french-onion-chicken-pot-pie", action: "remove", week: "2026-W50", who: "crews", today: "2026-12-12", fetchFn: g.fetchFn });
  assert.equal(r.changed, true); assert.deepEqual(r.plan.recipes, []);
  await assert.rejects(commitPlanEdit({ token: "x", repo: "o/r", item: "thyme", action: "have", week: "2026-W49", who: "crews", today: "2026-12-12", fetchFn: g.fetchFn }), e => e.status === 409 && e.staleWeek);
  const env = { GITHUB_TOKEN: "x", RECIPE_API_KEYS: "anna=" + "a".repeat(32), SESSION_SECRET: "s".repeat(32) };
  const mk = body => new Request("https://x/api/plan", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + "a".repeat(32) }, body: JSON.stringify(body) });
  assert.equal((await onRequestPost({ request: mk({ slug: "soup", action: "remove", week: "last week" }), env })).status, 400);
});

test("two phones tapping at the same second: each add re-applies on top of the other, nothing dropped", async () => {
  let file = "---\nweek: 2026-W51\nstarts: 2026-12-14\nrecipes: []\nnights: []\nextras: []\n---\n", head = 1, pending = [];
  const fetchFn = async (url, init = {}) => {
    const p = url.replace("https://api.github.com/repos/o/r", ""), m = init.method || "GET";
    const ok = b => new Response(JSON.stringify(b), { status: 200 });
    if (p.startsWith("/git/ref/")) return ok({ object: { sha: "h" + head } });
    if (p.startsWith("/git/commits/")) return ok({ tree: { sha: "t" } });
    if (p.startsWith("/contents/plans?")) return ok([{ name: "2026-W51.md" }]);
    if (p.startsWith("/contents/plans/2026-W51.md")) return ok({ content: Buffer.from(file).toString("base64") });
    if (p.startsWith("/contents/recipes/")) return ok({ content: Buffer.from("---\ntype: main\n---\n").toString("base64") });
    if (p === "/git/trees") return ok({ sha: "t:" + JSON.parse(init.body).tree[0].content });
    if (p === "/git/commits") { const b = JSON.parse(init.body); return ok({ sha: b.tree + "|" + b.parents[0] }); }
    if (p.startsWith("/git/refs/")) {
      const [tree, parent] = JSON.parse(init.body).sha.split("|");
      if (parent !== "h" + head) return new Response("{}", { status: m === "PATCH" && head % 2 ? 409 : 422 });   // not a fast forward
      file = tree.slice(2); head++; await new Promise(r => setTimeout(r, 5)); return ok({});   // the ref moves atomically, like GitHub
    }
    return new Response("{}", { status: 500 });
  };
  const [a, b] = await Promise.all([
    commitPlanEdit({ token: "x", repo: "o/r", slug: "gochujang-beef-bowls", action: "add", week: "2026-W51", who: "anna", today: "2026-12-13", fetchFn }),
    commitPlanEdit({ token: "x", repo: "o/r", slug: "miso-sablefish", action: "add", week: "2026-W51", who: "crews", today: "2026-12-13", fetchFn }),
  ]);
  assert.equal(a.changed && b.changed, true);
  assert.deepEqual(readPlan(file).recipes.sort(), ["gochujang-beef-bowls", "miso-sablefish"]);
});

test("GET /api/plan reads at the branch head and returns serves, add and the note for the live /week/", async () => {
  const { readCurrentPlan } = await import("../../functions/_lib/github.js");
  const g = fakeGit({ "plans/2026-W51.md": "---\nweek: 2026-W51\nstarts: 2026-12-14\nserves: 4\nrecipes: [soup]\nnights: [mon]\nextras: []\non_hand: [thyme]\nadd: [sourdough]\n---\nBig pot.\n" });
  const r = await readCurrentPlan({ token: "x", repo: "o/r", today: "2026-12-13", fetchFn: g.fetchFn });
  assert.deepEqual(r, { week: "2026-W51", starts: "2026-12-14", path: "plans/2026-W51.md", exists: true, recipes: ["soup"], nights: ["mon"], extras: [], on_hand: ["thyme"], serves: "4", add: ["sourdough"], note: "Big pot." });
  assert.ok(g.calls.some(c => c[1].includes("?ref=h1")));
});
