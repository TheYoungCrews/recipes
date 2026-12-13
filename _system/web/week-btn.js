// "Add to What's Cooking" buttons: <button data-week-slug="slug" hidden>. They stay hidden unless you're signed in
// (GET /api/plan answers 401 otherwise). A tap POSTs /api/plan, which commits plans/<week>.md, the only plan.
// On /week/, each dinner has a Remove button (<button data-week-remove>) instead of the add toggle. A tap confirms and
// sends the week the page shows, so a stale page can't change (or quietly miss) a different week.
// Live: GET /api/plan runs on load, when the tab comes back (focus, visibilitychange, back/forward) and after each save,
// then fires "kitchen:plan" so week-live.js redraws /week/ right away. Clicks are delegated, so redraws keep working.
// If you aren't signed in, a "Sign in to edit this week" link appears; cook.js provides the same Google/wallet sign-in.
(function () {
  // Also the /week/ "already have" checkboxes (input.have[data-have]): checking adds the item to the plan's on_hand.
  var $$ = function (s) { return [].slice.call(document.querySelectorAll(s)); };
  var BTN = "[data-week-slug]:not([data-week-remove])", RM = "[data-week-remove]", BOX = "input.have[data-have]";
  if (!document.querySelector(BTN + "," + RM + "," + BOX)) return;
  var queue = Promise.resolve();   // one save at a time, in tap order, so quick taps never overwrite each other
  var plan = null, busy = false, offered = false, lastGet = 0;
  function hdrs() { return window.KAUTH && window.KAUTH.headers ? window.KAUTH.headers() : { "content-type": "application/json" }; }
  function inPlan(s) { return !!plan && (plan.recipes.indexOf(s) >= 0 || plan.extras.indexOf(s) >= 0); }
  function shownWeek() { var el = document.getElementById("wklive"); return (el && el.dataset.week) || (plan && plan.week) || null; }
  function paint(b) {
    var on = inPlan(b.dataset.weekSlug), short = b.hasAttribute("data-short");
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? (short ? "✓ What’s Cooking" : "✓ On What’s Cooking (tap to remove)") : (short ? "+ What’s Cooking" : "+ Add to What’s Cooking");
  }
  function paintAll() {
    if (!plan) return;
    $$(BTN).forEach(function (b) { b.hidden = false; paint(b); });
    $$(RM).forEach(function (b) { b.hidden = false; });
    var boxes = $$(BOX);
    if (boxes.length) {
      document.documentElement.classList.add("havemode");
      var m = document.querySelector(".havemsg"); if (m) m.hidden = false;
      boxes.forEach(function (x) { x.hidden = false; });
    }
  }
  window.KWEEK = { paint: paintAll };
  function publish(p, inventory) {
    plan = p;
    try { document.dispatchEvent(new CustomEvent("kitchen:plan", { detail: { plan: p, inventory: inventory || null } })); } catch (e) {}
    paintAll();
  }
  function merge(p) { return Object.assign({}, plan || {}, p || {}); }
  function say(b, t) { var m = b.parentNode && b.parentNode.querySelector(".wkmsg"); if (m) m.textContent = t; }
  function editBox() { return document.querySelector(".wkedit"); }
  function sayEdit(t) {
    var box = editBox(); if (!box) return;
    box.hidden = false;
    var m = box.querySelector(".wkmsg"); if (m) m.textContent = t;
  }
  function offerSignIn() {
    var box = editBox(), btn = document.querySelector(".wksign");
    if (box) box.hidden = false;
    if (!btn || offered) return;
    offered = true;
    btn.addEventListener("click", function () {
      if (!window.KAUTH || !window.KAUTH.signIn) {
        sayEdit("Sign in on a recipe page first, then come back here.");
        return;
      }
      var slot = document.querySelector(".gsi");
      window.KAUTH.signIn(slot || btn.parentNode, sayEdit);
    });
  }
  function signedInUi() {
    var btn = document.querySelector(".wksign"); if (btn) btn.hidden = true;
    var slot = document.querySelector(".gsi"); if (slot) slot.innerHTML = "";
    var box = editBox(), m = box && box.querySelector(".wkmsg");
    if (m) m.textContent = "";
    if (box) box.hidden = true;
  }
  function start() {
    if (busy) return; busy = true; lastGet = Date.now();
    fetch("/api/plan", { credentials: "same-origin", headers: hdrs(), cache: "no-store" })
      .then(function (r) {
        if (r && r.ok) return r.json();
        if (r && r.status === 401 && document.querySelector(RM + "," + BOX)) offerSignIn();
        return null;
      })
      .then(function (p) { busy = false; if (!p) return; signedInUi(); publish(p); })
      .catch(function () { busy = false; });
  }
  function refresh() { if (plan && document.visibilityState !== "hidden" && Date.now() - lastGet > 1500) start(); }
  function post(body) {
    var run = function () {
      return fetch("/api/plan", { method: "POST", credentials: "same-origin", headers: hdrs(), body: JSON.stringify(body) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, j: j }; }, function () { return { ok: false, status: r.status, j: {} }; }); });
    };
    var p = queue.then(run, run); queue = p.catch(function () {}); return p;
  }
  // The page was showing an older week: show the current one and say so.
  function stale(x, sayFn) { if (x.status === 409 && x.j && x.j.stale) { sayFn(x.j.error); lastGet = 0; start(); return true; } return false; }
  document.addEventListener("change", function (ev) {
    var x = ev.target; if (!x.matches || !x.matches(BOX)) return;
    var li = x.closest("li"), want = x.checked, item = x.dataset.have;
    var m = function (t) { var el = document.querySelector(".havemsg"); if (el) { el.hidden = false; el.textContent = t; } };
    li.classList.toggle("done", want); li.classList.toggle("undone", !want);   // struck through right away
    m("Saving...");
    post({ action: want ? "have" : "unhave", item: item, week: shownWeek() }).then(function (r) {
      if (!r.ok) {
        x.checked = !want; li.classList.toggle("done", !want); li.classList.toggle("undone", want);
        if (!stale(r, m)) m((r.j && r.j.error) || "Couldn't save. Try again.");
        return;
      }
      publish(merge({ on_hand: r.j.on_hand }), r.j.inventory);
      m((want ? "Got it: " : "Back on the list: ") + item + (want ? ". Added to the inventory." : ". Taken off the inventory."));
    }, function () { x.checked = !want; li.classList.toggle("done", !want); li.classList.toggle("undone", want); m("Couldn't reach the kitchen. Try again."); });
  });
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest(BTN + "," + RM); if (!b) return;
    ev.preventDefault(); ev.stopPropagation();
    var s = b.dataset.weekSlug;
    if (b.hasAttribute("data-week-remove")) {
      var title = b.dataset.title || "this recipe";
      if (!confirm("Take " + title + " off this week?")) return;
      b.disabled = true; say(b, "Removing...");
      post({ slug: s, action: "remove", week: shownWeek() })
        .then(function (x) {
          b.disabled = false;
          if (!x.ok) { if (!stale(x, sayEdit)) say(b, x.j.error || "Couldn't save. Try again."); return; }
          var li = b.closest("li"); if (li) li.hidden = true;
          sayEdit(x.j.changed === false ? "Already off this week." : "Taken off this week.");
          if (x.j.plan) publish(merge(x.j.plan));
        })
        .catch(function () { b.disabled = false; say(b, "Couldn't reach the kitchen. Try again."); });
      return;
    }
    var action = inPlan(s) ? "remove" : "add";
    b.disabled = true; say(b, "Saving...");
    post({ slug: s, action: action, week: plan && plan.week })
      .then(function (x) {
        b.disabled = false;
        if (!x.ok) { if (!stale(x, function (t) { say(b, t); })) say(b, x.j.error || "Couldn't save. Try again."); return; }
        publish(merge(x.j.plan));
        say(b, !x.j.changed ? "Already set." : action === "add" ? "Added to " + x.j.week + "." : "Taken off " + x.j.week + ".");
      })
      .catch(function () { b.disabled = false; say(b, "Couldn't reach the kitchen. Try again."); });
  });
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", function (e) { if (e.persisted) { lastGet = 0; refresh(); } });   // back button on iPhone
  start();
  if (window.KAUTH && window.KAUTH.onSignedIn) window.KAUTH.onSignedIn.push(start);
})();
