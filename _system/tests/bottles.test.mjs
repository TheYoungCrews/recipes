// node --test _system/tests/bottles.test.mjs  Bottle taxonomy for the /cocktails/ finder (bottles.py) and the finder script's syntax.
import test from "node:test"; import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const py = (code) => execFileSync("python3", ["-c", `import sys, json\nsys.path.insert(0, "_system/scripts")\nimport bottles\n${code}`], { encoding: "utf8", cwd: root });
const needs = (ings) => JSON.parse(py(`print(json.dumps(bottles.needs_of(${JSON.stringify(ings)})[0]))`));

test("brands map to one canonical bottle and basics are ignored", () => {
  assert.deepEqual(needs(["punt e mes", "cocchi storico di torino", "sweet red vermouth", "lustau vermut rojo"]), [["sweet-vermouth"]]);
  assert.deepEqual(needs(["smith & cross rum", "aged dark rum", "santa teresa 1796", "el dorado 8 year", "light rum"]), [["rum"]]);
  assert.deepEqual(needs(["london dry gin", "roku", "jam jam gin", "tanqueray no. ten gin", "condesa gin"]), [["gin"]]);
  assert.deepEqual(needs(["lemon juice", "orange bitters", "angostura bitters", "simple syrup", "ginger beer", "club soda", "egg white", "ice", "orange peel", "honey", "mint", "espresso"]), []);
  assert.deepEqual(needs(["cynar", "lemon twist"]), [["cynar"]]);
});

test("a vague whiskey is covered by a named bourbon or rye, and ginger is not gin", () => {
  assert.deepEqual(needs(["whiskey"]), [["bourbon", "rye"]]);
  assert.deepEqual(needs(["whiskey", "bourbon"]), [["bourbon"]]);
  assert.deepEqual(needs(["fresh ginger", "ginger beer"]), []);
});

test("every cocktail in the repo is recognized, and a drink with no bottles never matches one", () => {
  const out = JSON.parse(py(`
import glob, re
items = []
for f in sorted(glob.glob("cocktails/*.md")):
    m = re.search(r"^ingredients:\\s*\\[(.*)\\]", open(f).read(), re.M)
    items.append({"slug": f.split("/")[-1][:-3], "ingredients": [i.strip().lower() for i in m.group(1).split(",")]})
items.append({"slug": "virgin", "ingredients": ["lime juice", "soda water"]})
d, unknown = bottles.build(items)
print(json.dumps({"unknown": unknown, "virgin": d["drinks"]["virgin"]["needs"], "cin": d["drinks"]["cin-cyn"]["needs"]}))`));
  assert.deepEqual(out.unknown, []);
  assert.deepEqual(out.virgin, []);
  assert.deepEqual(out.cin, [["gin"], ["sweet-vermouth"], ["cynar"]]);
});

test("cocktail-finder.js is valid JavaScript", () => {
  execFileSync("node", ["--check", path.join(root, "_system/web/cocktail-finder.js")]);
});

test("each cocktail gets a short line of main bottles plus defining flavors, with no garnish or basics", () => {
  const out = JSON.parse(py(`
import glob, re
items = []
for f in sorted(glob.glob("cocktails/*.md")):
    m = re.search(r"^ingredients:\\s*\\[(.*)\\]", open(f).read(), re.M)
    items.append({"slug": f.split("/")[-1][:-3], "ingredients": [i.strip().lower() for i in m.group(1).split(",")]})
d, unknown = bottles.build(items)
print(json.dumps({k: v["line"] for k, v in d["drinks"].items()}))`));
  assert.equal(out["bitter-giuseppe"], "Cynar, sweet vermouth, lemon");
  assert.equal(out["cin-cyn"], "Gin, sweet vermouth, Cynar");
  assert.equal(out["cynar-palmetto"], "Rum, sweet vermouth, Cynar");
  assert.equal(out["the-desk-job"], "Rum, sweet vermouth, Cynar");
  assert.equal(out["autumn-negroni"], "Gin, sweet vermouth, Campari, Cynar");
  assert.equal(out["daiquiri"], "Rum, lime");
  assert.equal(out["whiskey-smash"], "Bourbon or rye, mint, lemon");
  for (const [slug, line] of Object.entries(out)) {
    assert.ok(line.length > 0, slug);
    assert.ok(!/peel|twist|wheel|garnish|bitters|ice|water|—/i.test(line), slug + ": " + line);
    assert.ok(line.split(", ").length <= 6, slug + ": " + line);
  }
});

test("/cocktails/ rows carry the ingredient line in the static HTML", () => {
  // Render into a temp folder (not site/, which other test files rebuild at the same time).
  const html = execFileSync("python3", ["-c", `import sys, pathlib, tempfile
sys.path.insert(0, "_system/scripts")
import build, site_render
items = []
for d in ["recipes", "cocktails"]:
    for f in sorted(pathlib.Path(d).glob("*.md")):
        fm, body = build.parse_fm(f.read_text())
        items.append({**{k: fm.get(k, "") for k in ["title","slug","type","status","owner","rating","time_minutes","serves","source","source_url","credit","spirit"]}, "tags": fm.get("tags") or [], "ingredients": [i.lower() for i in fm.get("ingredients") or []], "body": body, "html": "", "photo": ""})
out = pathlib.Path(tempfile.mkdtemp())
site_render.static_pages(items, out)
print((out / "cocktails" / "index.html").read_text())`], { encoding: "utf8", cwd: root });
  const rows = [...html.matchAll(/<li data-slug="([^"]+)">/g)].length;
  const subs = [...html.matchAll(/<span class=cfsub>[^<]+<\/span>/g)].length;
  assert.ok(rows > 0);
  assert.equal(subs, rows);
  assert.match(html, /<li data-slug="bitter-giuseppe"><span class=cfmain><a href="\/r\/bitter-giuseppe">Bitter Giuseppe<\/a><span class=cfsub>Cynar, sweet vermouth, lemon<\/span>/);
});
