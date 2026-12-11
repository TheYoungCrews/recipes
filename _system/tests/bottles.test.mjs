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
