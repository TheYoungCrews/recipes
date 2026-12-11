// /cocktails/ bottle finder. The page ships a plain alphabetical list that works with no JavaScript; this file adds the
// bottle chips, the search box, the Make now / One bottle away sections and shareable ?bottles=a,b&q=text links.
// Data comes from the build (window.COCKTAILS = { bottles, labels, drinks: { slug: { needs: [[slug, ...], ...], t: "search text" } } }).
(function () {
  var D = window.COCKTAILS, finder = document.getElementById("finder");
  if (!D || !finder) return;
  var $ = function (id) { return document.getElementById(id); };
  var known = {};
  D.bottles.forEach(function (b) { known[b.slug] = true; });
  var rows = {}, order = [];
  [].forEach.call($("l-all").children, function (li) { rows[li.getAttribute("data-slug")] = li; order.push(li.getAttribute("data-slug")); });
  var sel = [], q = "";

  function label(slug) { return D.labels[slug] || slug; }
  function parse() {
    var p = new URLSearchParams(location.search);
    sel = (p.get("bottles") || "").split(",").map(function (s) { return s.trim().toLowerCase(); })
      .filter(function (s, i, a) { return known[s] && a.indexOf(s) === i; });
    q = (p.get("q") || "").trim();
  }
  function sync() {
    var parts = [];
    if (sel.length) parts.push("bottles=" + sel.join(","));
    if (q) parts.push("q=" + encodeURIComponent(q).replace(/%20/g, "+"));
    var url = location.pathname + (parts.length ? "?" + parts.join("&") : "") + location.hash;
    try { history.replaceState(null, "", url); } catch (e) {}
  }
  function textMatch(slug) {
    var words = q.toLowerCase().split(/\s+/).filter(Boolean), t = D.drinks[slug].t;
    return words.every(function (w) { return t.indexOf(w) >= 0; });
  }
  function status(slug) {
    var needs = D.drinks[slug].needs, missing = [], used = false;
    needs.forEach(function (n) {
      if (n.some(function (b) { return sel.indexOf(b) >= 0; })) used = true; else missing.push(n);
    });
    return { used: used, missing: missing };
  }
  function needText(missing) {
    return "Needs " + missing.map(function (n) { return n.map(label).join(" or "); }).join(", ");
  }
  function put(list, slug, note) {
    var li = rows[slug], old = li.querySelector(".cfneed");
    if (old) old.parentNode.removeChild(old);
    if (note) { var s = document.createElement("span"); s.className = "cfneed"; s.textContent = note; li.appendChild(s); }
    li.hidden = false;
    list.appendChild(li);
  }
  function section(id, list, n) {
    $(id).hidden = n === 0;
    $("n-" + id.slice(4)).textContent = n ? "(" + n + ")" : "";
    return list;
  }
  function render() {
    var make = [], one = [], more = [], plain = [];
    order.forEach(function (slug) {
      if (q && !textMatch(slug)) { rows[slug].hidden = true; return; }
      if (!sel.length) { plain.push(slug); return; }
      var s = status(slug);
      if (!s.used) { rows[slug].hidden = true; return; }
      (s.missing.length === 0 ? make : s.missing.length === 1 ? one : more).push([slug, s.missing]);
    });
    var holder = document.createDocumentFragment();
    ["l-make", "l-one", "l-more", "l-all"].forEach(function (id) { var ul = $(id); while (ul.firstChild) holder.appendChild(ul.firstChild); });
    plain.forEach(function (slug) { put($("l-all"), slug); });
    make.forEach(function (m) { put($("l-make"), m[0], ""); });
    one.forEach(function (m) { put($("l-one"), m[0], needText(m[1])); });
    more.forEach(function (m) { put($("l-more"), m[0], needText(m[1])); });
    $("sec-all").hidden = !!sel.length;
    section("sec-make", $("l-make"), make.length);
    section("sec-one", $("l-one"), one.length);
    section("sec-more", $("l-more"), more.length);
    var total = sel.length ? make.length + one.length + more.length : plain.length;
    $("cfnone").hidden = total !== 0;
    $("cfnone").textContent = sel.length
      ? (q ? "Nothing with those bottles matches that search. Try fewer words or another bottle." : "Nothing in the cookbook uses those bottles yet.")
      : "Nothing matches. Try another word.";
    $("n-all").textContent = "(" + plain.length + ")";
    $("cfallh").firstChild.nodeValue = q ? "Matches " : "All cocktails ";
    if (sel.length && !make.length && !one.length && more.length) $("sec-more").open = true;
    [].forEach.call(finder.querySelectorAll(".bchip"), function (b) {
      var on = sel.indexOf(b.getAttribute("data-b")) >= 0;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var hiddenOn = finder.querySelector("#cfmore .bchip.on");
    if (hiddenOn) $("cfmore").open = true;
    $("cfbar").hidden = !(sel.length || q);
    $("cfsum").textContent = sel.length ? sel.length + (sel.length === 1 ? " bottle: " : " bottles: ") + sel.map(label).join(", ") : "Search: " + q;
    $("cfcount").textContent = sel.length ? make.length + " to make now, " + one.length + " one bottle away" : "";
    sync();
  }
  function toggle(slug) {
    var i = sel.indexOf(slug);
    if (i >= 0) sel.splice(i, 1); else sel.push(slug);
    render();
  }
  finder.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".bchip");
    if (b) toggle(b.getAttribute("data-b"));
  });
  $("cfq").addEventListener("input", function () { q = this.value.trim(); render(); });
  $("cfclear").addEventListener("click", function () { sel = []; q = ""; $("cfq").value = ""; render(); });
  $("cfcopy").addEventListener("click", function () {
    var btn = this, done = function (ok) {
      btn.textContent = ok ? "Copied!" : "Copy failed, copy it from the address bar";
      setTimeout(function () { btn.textContent = "Copy link"; }, 1800);
    };
    var url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(legacy(url)); });
    } else done(legacy(url));
  });
  function legacy(text) {
    var t = document.createElement("textarea");
    t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(t);
    return ok;
  }
  parse();
  $("cfq").value = q;
  finder.hidden = false;
  render();
})();
