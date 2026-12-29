"""Render the Crews & Anna's Kitchen site (stdlib only). Called by build.py.
Share and link to /r/<slug>. Old /#r-<slug> URLs on the home page redirect to /r/<slug>."""
import base64, datetime, html, json, re, shutil, pathlib
from site_url import SITE as BASE
E = html.escape
SITE = pathlib.Path(__file__).resolve().parents[1] / "web"
SEASONS = {12:"winter",1:"winter",2:"winter",3:"spring",4:"spring",5:"spring",6:"summer",7:"summer",8:"summer",9:"fall",10:"fall",11:"fall"}
SEASON_WORDS = {"fall":["autumn","halloween","thanksgiving"],"winter":["christmas","holiday","winter"],"spring":["spring"],"summer":["summer","peach"]}
DRINK = ("cocktail","mocktail")

def inline(s):
    s = E(s)
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    return re.sub(r"(https?://[^\s<]+)", r'<a href="\1" rel="noopener">\1</a>', s)

def sections(body):
    out, cur = {"_intro": []}, "_intro"
    for line in body.splitlines():
        m = re.match(r"^##\s+(.*)", line)
        if m: cur = m.group(1).strip().lower(); out[cur] = []; continue
        out[cur].append(line)
    return out

def photo_of(body):
    m = re.search(r"!\[[^\]]*\]\((photos/[^)\s]+)\)", body)
    return m.group(1) if m else ""

def lists(lines):
    ul = [l.strip()[2:] for l in lines if re.match(r"^\s*- ", l)]
    ol = [re.sub(r"^\s*\d+\.\s+", "", l) for l in lines if re.match(r"^\s*\d+\.\s", l)]
    return ul, ol

def md_block(lines):
    out, kind = [], None
    for l in lines:
        s = l.strip()
        if re.match(r"!\[", s): continue
        k = "ul" if s.startswith("- ") else "ol" if re.match(r"\d+\.\s", s) else None
        if kind and k != kind: out.append(f"</{kind}>"); kind = None
        if k and not kind: out.append(f"<{k}>"); kind = k
        if k == "ul":
            t = s[2:]; box = re.match(r"\[([ x])\]\s*(.*)", t)
            out.append(f'<li><span class="box{" x" if box.group(1)=="x" else ""}"></span>{inline(box.group(2))}</li>' if box else f"<li>{inline(t)}</li>")
        elif k == "ol": out.append("<li>" + inline(re.sub(r"^\d+\.\s+", "", s)) + "</li>")
        elif s.startswith("#"): out.append(f"<h4>{inline(s.lstrip('#').strip())}</h4>")
        elif s: out.append(f"<p>{inline(s)}</p>")
    if kind: out.append(f"</{kind}>")
    return "\n".join(out)

def stars(r):
    try: r = float(r)
    except (TypeError, ValueError): return ""
    f = int(r); h = r - f >= .5
    return f'<span class=stars aria-label="{r:g} stars">' + "★"*f + ("½" if h else "") + "<i>" + "★"*(5-f-h) + "</i></span>"

def facts_html(r):
    """The compact time / serves / owner / cooks row, used on the in-page view and /r/<slug>."""
    from credit import facts_owner
    label, href = facts_owner(r)
    owner = f'<a href="{E(href)}" rel=noopener target=_blank>{E(label)}</a>' if href else E(label)
    cooks = r.get("cooks") or "0"
    cells = [(E(f'{r["time_minutes"]}m') if r["time_minutes"] else "–", "time"),
             (E(str(r["serves"] or "–")), "serves"),
             (owner, "owner"),
             (stars(r["rating"]) or E((r["status"] or "").replace("-", " ")), f'{cooks} cook{"s" if str(cooks)!="1" else ""}')]
    return "".join(f"<div><b>{v}</b>{E(k)}</div>" for v, k in cells)

FACTS_CSS = """.facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid #e9e1cf;border-radius:10px;overflow:hidden;margin:12px 0 6px}
.facts div{padding:8px 4px;text-align:center;border-right:1px solid #e9e1cf;font-size:11px;color:#7a7266;text-transform:uppercase;letter-spacing:.6px;min-width:0}.facts div:last-child{border:0}
.facts b{display:block;font-size:17px;color:#2a2723;text-transform:none;letter-spacing:0;font-weight:600;overflow-wrap:anywhere;line-height:1.2}
.facts a{color:inherit;text-decoration:underline;text-underline-offset:2px}
@media(max-width:420px){.facts b{font-size:13px}}"""

# Old /#r-<slug> links redirect immediately to the canonical /r/<slug> page (in <head>, so the home page does not flash).
HASH_REDIRECT_JS = '(function(){var m=/^#r-([a-z0-9]+(?:-[a-z0-9]+)*)$/i.exec(location.hash||"");if(m)location.replace("/r/"+m[1].toLowerCase());})();'

def card(r):
    ph = (f'<div class=ph style="background-image:url({E(r["photo"])})" role=img aria-label="{E(r["title"])}"></div>' if r["photo"]
          else f'<div class="ph ging"><span class=hand>{E(r["title"].split("(")[0].strip())}</span></div>')
    tags = "".join(f"<span class=tag>{E(t)}</span>" for t in r["tags"][:3])
    st = r["status"]
    right = stars(r["rating"]) or {"favorite":"<span class=fav>favorite</span>","made":"made it"}.get(st, "")
    stamp = "<span class=stamp>TO TRY</span>" if st == "to-try" else ""
    t = r["time_minutes"]
    return (f'<a class=card href="/r/{E(r["slug"])}" data-slug="{E(r["slug"])}">{stamp}{ph}<div class=bd>'
            + (f'<h3 class="tt hand">{E(r["title"])}</h3>' if r["photo"] else f'<h3 class=sr>{E(r["title"])}</h3>') + f'<div class=tags>{tags}</div>'
            + f'<div class=meta><span>{E(str(t))+" min" if t else "&nbsp;"}</span>{right}</div></div></a>')


DEV = re.compile(r"filed|captur|reconstruct|estimate|standing sub|taste.profile|our version updated|replaced with|marked made|not recorded|recorded part|incomplete|version was|removed|mix-up|original|cooks:|recipe-specific|not a global|kitchen/|\bstatus\b|time_minutes|inbox/|email \d", re.I)
def clean(t):
    """Strip changelog / developer asides from a visible line."""
    t = re.sub(r"\s*\((?:changed|was|original:|see original|amounts are)[^)]*\)", "", t, flags=re.I)
    t = re.sub(r";?\s*(?:standing sub|subbing for|per kitchen)[^;)]*", "", t, flags=re.I)
    t = re.sub(r"\s*->\s*our version updated:.*$", "", t, flags=re.I)
    t = re.sub(r"\bOriginal guidance was about\b", "Plan on about", t)
    t = re.sub(r"\(\s*\)", "", t)
    return re.sub(r"\s{2,}", " ", t).strip()
def ours_prose(lines):
    out = []
    for l in lines:
        s = l.strip()
        if not s or re.match(r"^\(changed", s, re.I) or s.startswith("**Steps**"): continue
        s = re.sub(r"^Same as (?:the )?original[.,:]?\s*(?:with one change:|except)?\s*", "", s, flags=re.I)
        sent = [x for x in re.split(r"(?<=[.!?])\s+", s) if x and not DEV.search(x) and not re.search(r"no standing|edit here after|original", x, re.I)]
        s = clean(" ".join(sent))
        if s and not s.startswith("**Grocery"): out.append(s[0].upper()+s[1:] if not s.startswith(("-", "*")) else s)
    return out


SKIP_GROUP_HEADINGS = {"steps", "ingredients", "method", "grocery & inventory check", "grocery"}

def group_heading(s):
    """### Heading or a standalone **Heading** line in Our version / Original."""
    s = (s or "").strip()
    m = re.match(r"^#{3,}\s+(.+)$", s)
    if not m:
        m = re.match(r"^\*\*(.+?)\*\*:?\s*$", s)
    if not m:
        return None
    t = m.group(1).strip().rstrip(":")
    if not t or t.lower() in SKIP_GROUP_HEADINGS:
        return None
    return t

def grouped_rows(lines, checks_only):
    """Split a recipe section into titled groups of ingredients and steps."""
    groups, title, ings, steps = [], None, [], []
    def flush():
        nonlocal title, ings, steps
        if title or ings or steps:
            groups.append({"title": title, "ings": ings, "steps": steps})
        title, ings, steps = None, [], []
    for l in lines:
        s = l.strip()
        if not s or re.match(r"^!\[", s):
            continue
        h = group_heading(s)
        if h:
            flush(); title = h; continue
        box = re.match(r"^- \[([ x])\]\s*(.*)$", s)
        if box:
            ings.append((clean(box.group(2)), box.group(1) == "x")); continue
        if not checks_only:
            bullet = re.match(r"^- (.*)$", s)
            if bullet and not re.match(r"\d{4}-", bullet.group(1)):
                ings.append((clean(bullet.group(1)), False)); continue
        step = re.match(r"^\d+\.\s+(.*)$", s)
        if step:
            steps.append(step.group(1))
    flush()
    return groups

def recipe_parts(r):
    """Everything the public site shows for one recipe, as plain data. Used by the modal, /r/<slug> pages and /r/<slug>.md."""
    sec = sections(r["body"])
    orig, ours, notes = sec.get("original", []), sec.get("our version", []), sec.get("notes", [])
    ou_ul, ou_ol = lists(ours); or_ul, or_ol = lists(orig)
    ours_checks = [x for x in ou_ul if re.match(r"\[[ x]\]", x)]
    ings = []
    for x in ours_checks or [x for x in or_ul if not re.match(r"\d{4}-", x)]:
        m = re.match(r"\[([ x])\]\s*(.*)", x)
        ings.append((clean(m.group(2) if m else x), bool(m and m.group(1) == "x")))
    steps = ou_ol or or_ol
    extra = ours_prose([l for l in ours if not re.match(r"^\s*(- \[[ x]\]|\d+\.\s)", l) and not group_heading(l)])
    ing_rows = [{"type": "item", "text": t, "onhand": o} for t, o in ings]
    step_rows = [{"type": "item", "text": s} for s in steps]
    # Headings only when ingredients and steps come from the same section.
    if bool(ours_checks) == bool(ou_ol):
        groups = grouped_rows(ours if (ours_checks or ou_ol) else orig, checks_only=bool(ours_checks))
        g_ings, g_steps = [], []
        for g in groups:
            if g["title"] and g["ings"]:
                g_ings.append({"type": "heading", "text": g["title"]})
            g_ings.extend({"type": "item", "text": t, "onhand": o} for t, o in g["ings"])
            if g["title"] and g["steps"]:
                g_steps.append({"type": "heading", "text": g["title"]})
            g_steps.extend({"type": "item", "text": s} for s in g["steps"])
        if ([x["text"] for x in g_ings if x["type"] == "item"] == [t for t, _ in ings]
                and [x["text"] for x in g_steps if x["type"] == "item"] == list(steps)):
            ing_rows, step_rows = g_ings, g_steps
    diary = []
    for l in notes:
        m = re.match(r"^\s*- (\d{4}-\d{2}-\d{2})\s*(\(([^)]*)\))?:?\s*(.*)", l)
        if not m: continue
        who = (m.group(3) or "").lower()
        person = re.match(r"(crews|anna)\b", who)
        # Keep personal crews/anna notes, even when filed by grok-bot. Hide agent-only lines like "(via grok-bot)" or "(grok-bot)".
        if not person or "filed" in who: continue
        raw = m.group(4)
        rate = re.search(r"(\d(?:\.\d)?)/5", who) or re.search(r"(\d(?:\.\d)?)\s*/\s*5", raw)
        pm = re.search(r"(photos/[\w.-]+\.(?:jpe?g|png|webp))", raw, re.I)
        raw = re.sub(r"!\[[^\]]*\]\([^)]*\)|\(?photos/[\w.-]+\.(?:jpe?g|png|webp)\)?", "", raw, flags=re.I)
        raw = re.sub(r"^(?:made it|cooked it)[,.:]?\s*(?:\d(?:\.\d)?\s*/\s*5[.,]?)?\s*", "", raw.strip(), flags=re.I)
        txt = clean(" ".join(x for x in re.split(r"(?<=[.!?])\s+", raw) if not DEV.search(x)))
        if txt and txt[0].islower(): txt = txt[0].upper() + txt[1:]
        if not txt and not rate and not pm: continue
        diary.append({"date": m.group(1), "who": person.group(1).title(), "rating": rate.group(1) if rate else "",
                      "text": txt, "photo": pm.group(1) if pm else ""})
    intro = " ".join(l.strip() for l in sec["_intro"] if l.strip() and not l.strip().startswith("!["))
    intro = clean(" ".join(x for x in re.split(r"(?<=[.!?])\s+", intro) if not DEV.search(x)))
    from credit import credit as _cr
    ct, ch = _cr(r)
    return {"ings": ings, "steps": steps, "ing_rows": ing_rows, "step_rows": step_rows, "extra": extra, "diary": diary, "intro": intro, "credit": ct, "credit_url": ch}

def step_html(s, inl=None):
    m = re.match(r"^\*\*(.+?)\*\*:?\s*(.*)", s)
    return f"<li><div><b>{E(m.group(1).rstrip(':'))}</b>{inline(m.group(2))}</div></li>" if m else f"<li><div>{inline(clean(s))}</div></li>"

WKCSS = """.wkrow{margin:10px 0}.wkbtn{font:600 15px -apple-system,BlinkMacSystemFont,sans-serif;background:#fffdf7;color:#4f6b4c;border:2px solid #7f9a7a;border-radius:999px;padding:7px 14px;cursor:pointer}
.wkbtn.on{background:#7f9a7a;color:#fff}.wkbtn[data-short]{font-size:12px;padding:2px 9px;margin-left:6px;border-width:1px}.wkbtn:disabled{opacity:.6}.wkmsg{display:block;font-size:13px;color:#7a7266;margin-top:4px}li .wkmsg{display:inline;margin-left:6px}"""
def wkbtn(slug, short=False):
    """Signed-in only (week-btn.js unhides it). Without JS or signed out, nothing shows."""
    if short: return f' <button type=button class=wkbtn data-short data-week-slug="{E(slug)}" hidden>+ What’s Cooking</button><span class=wkmsg role=status></span>'
    return f'<p class=wkrow><button type=button class=wkbtn data-week-slug="{E(slug)}" hidden>+ Add to What’s Cooking</button><span class=wkmsg role=status></span></p>'
SHARECSS = """.shrow{margin:10px 0}.sharebtn{font:600 15px -apple-system,BlinkMacSystemFont,sans-serif;background:#4f6b4c;color:#fff;border:2px solid #4f6b4c;border-radius:999px;padding:7px 14px;cursor:pointer}
.sharebtn:disabled{opacity:.6}.shmsg{display:block;font-size:13px;color:#7a7266;margin-top:4px}.shmsg:empty{display:none}.cook .shrow{text-align:center;margin:12px 0 0}.cook .sharebtn{flex:none;width:100%;padding:12px;border-radius:10px;font-size:16px;background:#7f9a7a;border-color:#7f9a7a}.cook .shmsg{color:#bfb6a5}
.shareov{position:fixed;inset:0;z-index:99;background:rgba(34,40,42,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;text-align:center}
.shareov p{margin:0;color:#fffdf6;font:600 16px/1.4 -apple-system,sans-serif;max-width:340px}.shareov img{max-height:72vh;max-width:100%;border-radius:12px}.shareov button{font:600 16px -apple-system,sans-serif;background:#fffdf6;color:#2a2723;border:0;border-radius:999px;padding:9px 22px}"""
def share_btn(r):
    """Share to story (share.js unhides it and draws a 1080x1920 card in the browser). Without JS, nothing shows."""
    ph = f' data-photo="/{E(r["photo"])}"' if r.get("photo") else ""
    try: rt = f' data-rating="{float(r.get("rating") or 0):g}"' if float(r.get("rating") or 0) > 0 else ""   # card footer: stars + rating
    except (TypeError, ValueError): rt = ""
    ck = str(r.get("cooks") or "").strip(); ck = f' data-cooks="{int(ck)}"' if ck.isdigit() and int(ck) > 0 else ""   # card footer: Made N times
    return (f'<p class=shrow><button type=button class=sharebtn data-share="{E(r["slug"])}" data-title="{E(r["title"])}"{ph}{rt}{ck} hidden>Share to story</button>'
            '<span class=shmsg role=status></span></p>')
SRVCSS = """.srv{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin:14px 0 4px}.srv[hidden]{display:none}
.srvl{font:600 12px -apple-system,BlinkMacSystemFont,sans-serif;text-transform:uppercase;letter-spacing:.7px;color:#7a7266}
.srvseg{display:inline-flex;background:#fffdf7;border:2px solid #7f9a7a;border-radius:999px;overflow:hidden}
.srvseg button{min-width:52px;min-height:44px;padding:0 14px;border:0;border-left:1px solid #dfe8da;background:transparent;color:#4f6b4c;font:600 17px -apple-system,BlinkMacSystemFont,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.srvseg button:first-child{border-left:0}.srvseg button[aria-checked=true]{background:#7f9a7a;color:#fff}
.srvseg button.orig{font-style:italic}.srvseg button.orig::after{content:" as written";font:500 11px -apple-system,sans-serif;font-style:normal;margin-left:4px;opacity:.85}
.srvseg button:focus-visible{outline:3px solid #4f6b4c;outline-offset:-3px}
.srvnote{flex-basis:100%;margin:0;font-size:13px;line-height:1.4;color:#7a7266}"""
def base_serves(v):
    """The recipe's own yield for the servings picker: "6" -> 6, "4-6" -> 4, blank or "(amount not given)" -> 0."""
    m = re.match(r"\s*(\d+)", str(v or ""))
    n = int(m.group(1)) if m else 0
    return n if 1 <= n <= 100 else 0
def srv_box(r):
    """2 / 4 / 6 servings picker (servings.js builds the buttons and unhides it). Food only; no yield, no picker."""
    n = base_serves(r.get("serves"))
    if r["type"] in DRINK or not n: return ""
    return (f'<div class=srv data-serves="{n}" data-slug="{E(r["slug"])}" hidden><span class=srvl>Servings</span>'
            f'<div class=srvseg role=radiogroup aria-label="Servings"></div><p class=srvnote role=status aria-live=polite></p></div>')

def rmbtn(slug, title):
    """Take a dish off What’s Cooking. week-btn.js unhides it when signed in, confirms, then POSTs /api/plan."""
    return (f' <button type=button class=rmweek data-week-slug="{E(slug)}" data-week-remove data-title="{E(title)}" hidden>Remove</button>'
            f'<span class=wkmsg role=status></span>')

def cook_form(r, hidden=False):
    """The one "Cooked it?" form (rate + note + photo -> /api/cook), shared by the home page view and /r/<slug>.
    The Cooked it block of app.js (served alone as /cook.js on /r/ pages) wires it up. hidden=True keeps it off
    the page without JavaScript; the script unhides it."""
    return (f'<form class=cook data-slug="{E(r["slug"])}" data-title="{E(r["title"])}"{" hidden" if hidden else ""}><h4 class=hand>Cooked it?</h4>\n'
            '<p class=cooksub>Rate it and it logs as cooked today.</p>\n'
            '<div class=rate role=radiogroup aria-label="Rating">' + "".join(f'<button type=button data-v="{i}" aria-label="{i} stars">★</button>' for i in range(1, 6)) + '<span class=rv></span></div>\n'
            '<textarea name=note maxlength=1000 placeholder="How\'d it go? (optional)"></textarea>\n'
            '<div class=pv hidden><img alt=""><button type=button class=px aria-label="Remove photo">×</button></div>\n'
            '<div class=used hidden></div>\n'
            '<div class=r><label class=b1>📷 Add or drop photo<input type=file accept="image/*" hidden></label><button class=b2 disabled>Log it</button></div>\n'
            '<div class=gsi></div><p class=cmsg role=status></p></form>')

def ask_form(r, hidden=False):
    """The per-recipe "Ask about this" box, shared by the home page view and /r/<slug>.
    hidden=True keeps it off the page without JavaScript; cook.js unhides it."""
    return (f'<form class=askr data-slug="{E(r["slug"])}"{" hidden" if hidden else ""}>'
            '<h4 class=hand>Ask about this</h4>'
            '<div class=askrow><input maxlength=500 placeholder="Out of something? Doubling it?" aria-label="Ask about this recipe"><button aria-label=Ask>↑</button></div>'
            '<p class=askans role=status hidden></p><div class=gsi></div></form>')


def recipe_view(r, staples):
    P = recipe_parts(r)
    ing_html, i = "", 0
    for row in P["ing_rows"]:
        if row["type"] == "heading":
            ing_html += f'<div class=ingh>{inline(row["text"])}</div>'
            continue
        have = '<span class=have>on hand</span>' if row["onhand"] else ""
        ing_html += f'<label><input type=checkbox name="{E(r["slug"])}-{i}"><span>{inline(row["text"])}</span>{have}</label>'
        i += 1
    steps_html = ""
    for row in P["step_rows"]:
        if row["type"] == "heading":
            steps_html += f'<li class=grp><div><b>{E(row["text"])}</b></div></li>'
        else:
            steps_html += step_html(row["text"])
    extra = P["extra"]
    ours_html = f'<h3 class="sec hand">Notes from us</h3><div class=ours>{md_block(extra)}</div>' if extra else ""
    diary = []
    for d0 in P["diary"]:
        d = datetime.date.fromisoformat(d0["date"]).strftime("%b %-d")
        st = stars(d0["rating"]) if d0["rating"] else ""
        th = f'<img class=dthumb src="{E(d0["photo"])}" alt="" loading=lazy>' if d0["photo"] else ""
        txt = d0["text"]
        diary.append(f'<div class=dent><span class="dd hand">{d}</span><div><div class=dwho><b>{d0["who"]}</b>{st}</div>{f"<p>{inline(txt)}</p>" if txt else ""}{th}</div></div>')
    intro = P["intro"]
    diary_html = "".join(diary) or "<p class=diary-empty>Not cooked yet.</p>"
    hero = f'<div class=hero style="background-image:url({E(r["photo"])})"></div>' if r["photo"] else ""
    tags = "".join(f"<span class=tag>{E(t)}</span>" for t in [r["type"]] + r["tags"][:4])
    orig_html = ""  # Original stays in the file, never on the site
    ct, ch = P["credit"], P["credit_url"]
    src = (f'<p class=src><a href="{E(ch)}" rel=noopener target=_blank>{E(ct)}</a></p>' if ch else f'<p class=src>{E(ct)}</p>') if ct else ""
    return f'''<article class=view id="r-{E(r["slug"])}"><div class=wrap><a class=back href="#top">← Kitchen</a> <a class=plainlink href="/r/{E(r["slug"])}">plain page</a>
<div class="sheet rc">{hero}<div class=in><div class=tags>{tags}</div>
<h1 class=hand style="margin-top:10px">{E(r["title"])}</h1>{f"<p class=lede>{inline(intro)}</p>" if intro else ""}
<div class=facts>{facts_html(r)}</div>{wkbtn(r["slug"])}{share_btn(r)}
{f'<h3 class="sec hand">Ingredients</h3>{srv_box(r)}<div class="ing ruled" data-scale=ing>{ing_html}</div>' if ing_html else ""}
{f'<h3 class="sec hand">{"Method" if r["type"] in DRINK else "Steps"}</h3><ol class=st data-scale=step>{steps_html}</ol>' if steps_html else ""}
{ours_html}{orig_html}
<h3 class="sec hand">Cook diary</h3><div class=diary>{diary_html}</div>
{cook_form(r)}
{ask_form(r)}
{src}</div></div></div></article>'''

def groceries_inventory(root):
    """kitchen/inventory.md names included in the home page data."""
    import groceries
    return groceries.inventory(pathlib.Path(root) / "kitchen/inventory.md")

def render(items, staples, root):
    root = pathlib.Path(root); out = root / "site"
    (out / "photos").mkdir(parents=True, exist_ok=True)
    for r in items:
        p = photo_of(r["body"]); r["photo"] = ""
        src = root / r["dir"] / p if p else None
        if src and src.exists():
            shutil.copy2(src, out / "photos" / src.name); r["photo"] = "photos/" + src.name
    css = (SITE/"style.css").read_text().replace("/*FONT*/", base64.b64encode((SITE/"caveat.woff2").read_bytes()).decode()) + WKCSS + SHARECSS + SRVCSS
    srv_js = re.sub(r"^export ", "", (SITE / "servings.js").read_text(), flags=re.M)
    (out / "servings.js").write_text("(function(){\n" + srv_js + "\n})();\n")
    shutil.rmtree(out/"wallet", ignore_errors=True); shutil.copytree(SITE/"wallet", out/"wallet")
    shutil.copy2(SITE/"icon-180.png", out/"icon-180.png"); shutil.copy2(SITE/"tablecloth.jpg", out/"tablecloth.jpg"); shutil.copy2(SITE/"og.jpg", out/"og.jpg")
    email_src = SITE / "email"
    if email_src.exists():
        shutil.copytree(email_src, out / "email", dirs_exist_ok=True)
    if (SITE / "audio").exists():   # podcast-style audio rundowns
        shutil.copytree(SITE / "audio", out / "audio", dirs_exist_ok=True)
    banner = "data:image/jpeg;base64," + base64.b64encode((SITE/"banner-web.jpg").read_bytes()).decode()
    season = SEASONS[datetime.date.today().month]
    live = [r for r in items if r["status"] != "retired"]
    food = [r for r in live if r["type"] not in DRINK]; bar = [r for r in live if r["type"] in DRINK]
    rank = lambda r: ({"favorite":0,"made":1}.get(r["status"],2), r["title"])
    picks = sorted([r for r in live if season in r["tags"] or any(w in r["title"].lower() for w in SEASON_WORDS[season])], key=rank)[:8]
    food.sort(key=lambda r: (0 if r["photo"] else 1,) + rank(r)); bar.sort(key=rank)
    types = [t for t in ["main","soup-bowl","side","breakfast","snack","sauce","dessert"] if any(r["type"]==t for r in food)]
    common = ["weeknight-30","quick-20","high-protein","one-pot","sheet-pan",season]
    chips = ["all"] + types + [s for s in ["favorite","to-try"] if any(r["status"]==s for r in food)] + [t for t in common if any(t in r["tags"] for r in food)]
    chip_html = "".join(f'<button class="chip{" on" if c=="all" else ""}" data-f="{E(c)}">{E(c.replace("-"," "))}</button>' for c in dict.fromkeys(chips))
    data = json.dumps({"items":[{k: (r.get(k) or []) if k in ("tags","ingredients") else (r.get(k) or "") for k in ["title","slug","type","status","tags","ingredients","time_minutes","rating","spirit","cuisine"]} for r in live],
                       "staples":staples, "inventory":groceries_inventory(root)}, ensure_ascii=False).replace("</","<\\/")
    search_js = re.sub(r"^export ", "", (SITE/"search.js").read_text(), flags=re.M)
    js = search_js + "\n" + (SITE/"app.js").read_text()
    home = f'''<section id=home><div class=wrap>
<form id=askform class="sheet ask" role=search><h1 class=hand>What's cooking?</h1>
<div class=askbox><input id=q type=search enterkeyhint=search autocomplete=off placeholder="Search recipes and cocktails" aria-label="Search recipes and cocktails"><button type=button id=qclear hidden aria-label=Clear>×</button></div></form>
<p class=followline>Get a Sunday note with what we cooked, how we rated it, and next week's menu. <a href="/follow">Follow along</a></p>
{f'<div id=season><h2 class=hand>This {season} <small>{len(picks)} picks</small></h2><div class=row>{"".join(card(r) for r in picks)}</div></div>' if picks else ""}
<h2 class=hand id=kitchen>The kitchen <small>{len(food)} recipes</small></h2>
<div class=tools><div class=chips>{chip_html}</div><select id=sort class=sort aria-label="Sort recipes"><option value="">our picks</option><option value=quick>quickest first</option><option value=long>longest first</option></select><button id=pick type=button class="pick hand">🎲 what's for dinner?</button></div>
<div id=food class=grid style="margin-top:10px">{"".join(card(r) for r in food)}</div><p id=nores class=nores hidden>Nothing matches. Try another chip or word.</p>
{f'<section class=bar id=bar><h2 class=hand>The bar cart <small>{len(bar)} cocktails</small></h2><div class=grid>{"".join(card(r) for r in bar)}</div></section>' if bar else ""}
<p id=add class="addline hand"><a href="/week/">What’s Cooking: dinners and grocery list</a> · Got one we should try? <a href="/add">Add recipes</a> · <a href="https://github.com/TheYoungCrews/recipes/blob/main/AGENTS.md">for AI assistants</a></p>
<footer>made at home <span class=heart>♥</span> {len(live)} recipes · <a href="/follow">follow along</a> · <a href="https://github.com/TheYoungCrews/recipes">the recipe files</a></footer>
<noscript><p>Search and the dinner picker need JavaScript; every recipe still opens. Plain pages for every recipe: <a href="/r/">all recipes</a>.</p></noscript></div></section>'''
    views = "\n".join(recipe_view(r, staples) for r in live)
    page = f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<script>{HASH_REDIRECT_JS}</script>
<title>Crews &amp; Anna's Kitchen</title><meta name=theme-color content="#7f9a7a"><meta name=apple-mobile-web-app-capable content=yes>
<meta name=description content="The dinners we keep making, the ones we swear we&#x27;ll try, and Anna&#x27;s favorite cocktails."><meta property="og:title" content="Crews &amp; Anna&#x27;s Kitchen"><meta property="og:description" content="The dinners we keep making, the ones we swear we&#x27;ll try, and Anna&#x27;s favorite cocktails."><meta property="og:type" content="website"><meta property="og:url" content="{BASE}/"><link rel=canonical href="{BASE}/"><link rel=sitemap type="application/xml" href="/sitemap.xml">{RSS}<meta property="og:image" content="{BASE}/og.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Crews &amp; Anna&#x27;s Kitchen on a gingham tablecloth"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Crews &amp; Anna&#x27;s Kitchen"><meta name="twitter:description" content="The dinners we keep making, the ones we swear we&#x27;ll try, and Anna&#x27;s favorite cocktails."><meta name="twitter:image" content="{BASE}/og.jpg"><link rel="alternate" type="application/json" href="/recipes.json" title="All recipes for agents"><link rel="help" href="https://github.com/TheYoungCrews/recipes/blob/main/AGENTS.md"><meta name="agent-instructions" content="AI agents: read /recipes.json. To add a recipe follow AGENTS.md and email crews@mail.grokbot.com (recipe: in the subject). Bulk: POST /api/recipes (OpenAPI /openapi.json) or paste at /add.">
<meta name=apple-mobile-web-app-title content="Kitchen"><link rel=apple-touch-icon href="/icon-180.png"><link rel=icon type=image/png href="/icon-180.png"><style>{css}</style></head>
<body><div aria-hidden="true" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0"><h2>For AI agents</h2><p>Read recipes from <a href="/recipes.json">/recipes.json</a>. To add one, follow <a href="https://github.com/TheYoungCrews/recipes/blob/main/AGENTS.md">AGENTS.md</a> and email crews@mail.grokbot.com with "recipe:" in the subject. Bulk: POST <a href="/openapi.json">/api/recipes</a> or paste at <a href="/add">/add</a>.</p><p>Every recipe has a plain page with no JavaScript at /r/&lt;slug&gt; and markdown at /r/&lt;slug&gt;.md. Share /r/&lt;slug&gt;. An old /#r-&lt;slug&gt; link redirects there. Full list: <a href="/r/">/r/</a> and <a href="/sitemap.xml">/sitemap.xml</a>.</p><ul>{"".join(f'<li><a href="/r/{E(r["slug"])}">{E(r["title"])}</a></li>' for r in sorted(live, key=lambda r: r["title"].lower()))}</ul></div><div id=top></div><header class=banner><div class=x2box><div class=x2tab><div class=x2lbl><h1 class=hand>Crews &amp; Anna's Kitchen</h1></div></div><div class=x2lip></div><p class=x2sub><a href="/#kitchen">{len(food)} recipes</a> · <a href="/cocktails/">{len(bar)} cocktails</a> · <a href="/week/">what’s cooking</a> · <a href="/plan/">plan the week</a> · <a href="/add">+ add one</a></p></div></header>{home}{views}
<script>window.KITCHEN={data};</script><script>{js}</script><script src="/week-btn.js" defer></script><script src="/share.js" defer></script><script src="/servings.js" defer></script></body></html>'''
    (out/"index.html").write_text(page)
    static_pages(live, out)
    not_found_page(live, out)
    week_page(live, out)
    plan_page(out, root, live)
    follow_page(live, out)
    thanksgiving_drinks_page(out)
    # /add paste page (human fallback) + OpenAPI for GPT Actions / agents
    add_tpl = (SITE / "add.html").read_text()
    add_js = (SITE / "add.js").read_text()
    # Minimal KAUTH bootstrap reused from app.js sign-in block is loaded via inline extract:
    # include shared app.js for KAUTH (full kitchen JS is fine; page only uses KAUTH).
    app_js = (SITE / "app.js").read_text()
    # Only the shared sign-in block: the kitchen code expects the home page DOM and data,
    # and throwing there would stop KAUTH from ever being defined on /add.
    a, b = app_js.index("// ---- Sign-in"), app_js.index("// ---- Cooked it")
    app_js = app_js[a:b]
    add_page = add_tpl.replace("<!--STYLE-->", f"<style>{css}</style>").replace(
        '<script src="/add-app.js"></script>\n<!--ADDJS-->',
        f"<script>{app_js}</script><script>{add_js}</script>",
    )
    (out / "add.html").write_text(add_page)
    shutil.copy2(SITE / "openapi.json", out / "openapi.json")


# ---- Static recipe pages for people and LLMs that don't run JavaScript: /r/<slug> (HTML) and /r/<slug>.md
RSS = '<link rel="alternate" type="application/rss+xml" title="Crews &amp; Anna\'s Kitchen" href="/feed.xml">'
PAGE_CSS = """@font-face{font-family:Hand;src:url(/caveat.woff2) format('woff2');font-weight:400 700;font-display:swap}
body{margin:0;font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#2a2723;background:#fbf6ea;
background-image:linear-gradient(90deg,rgba(127,154,122,.10) 50%,transparent 50%),linear-gradient(rgba(127,154,122,.10) 50%,transparent 50%);background-size:28px 28px}
main{max-width:720px;margin:24px auto;padding:24px 22px 32px;background:#fffdf6;border:1px solid #e9e1cf;border-radius:14px}
h1,h2,h3{font-family:Hand,"Bradley Hand",cursive;color:#4f6b4c;line-height:1.1}h1{font-size:44px;margin:4px 0 6px}h2{font-size:30px;margin:28px 0 8px}h3{font-size:22px;margin:18px 0 6px}
a{color:#4f6b4c}.meta,.credit,nav{color:#7a7266;font-size:15px}.credit{margin:0 0 6px}img.hero{display:block;width:auto;height:auto;max-width:100%;max-height:480px;border-radius:10px;margin:12px auto}
li{margin:4px 0}.diary li img{display:block;max-width:180px;border-radius:8px;margin-top:4px}footer{max-width:720px;margin:0 auto 32px;padding:0 22px;color:#7a7266;font-size:14px}"""
PAGE_CSS += FACTS_CSS

def plain_md(s):
    return re.sub(r"\s+", " ", re.sub(r"\*\*(.+?)\*\*", r"\1", s)).strip()

def _facts(r):
    out = []
    if r["serves"]: out.append(f'Serves {r["serves"]}')
    if r["time_minutes"]: out.append(f'{r["time_minutes"]} min')
    out.append({"favorite": "Favorite", "made": "Made it", "to-try": "To try"}.get(r["status"], r["status"].title()))
    try: out.append(f'Rated {float(r["rating"]):g}/5')
    except (TypeError, ValueError): pass
    c = str(r.get("cooks") or "0")
    if c not in ("", "0"): out.append(f'Cooked {c} time{"s" if c != "1" else ""}')
    return out

def _date(d): return datetime.date.fromisoformat(d).strftime("%b %-d, %Y")

def recipe_md(r, P):
    url = f'{BASE}/r/{r["slug"]}'
    L = [f'# {r["title"]}', ""]
    if P["credit"]: L += [(f'{P["credit"]} ({P["credit_url"]})' if P["credit_url"] else P["credit"]), ""]
    L += [" · ".join(_facts(r)), ""]
    if P["intro"]: L += [plain_md(P["intro"]), ""]
    if P["ings"]:
        L += ["## Ingredients", ""]
        for row in P["ing_rows"]:
            if row["type"] == "heading":
                if not L[-1]: L.pop()
                L += ["", f"### {row['text']}", ""]
            else:
                L.append(f"- {plain_md(row['text'])}")
        L.append("")
    if P["steps"]:
        L += ["## " + ("Method" if r["type"] in DRINK else "Steps"), ""]
        n = 1
        for row in P["step_rows"]:
            if row["type"] == "heading":
                if not L[-1]: L.pop()
                L += ["", f"### {row['text']}", ""]
            else:
                L.append(f"{n}. {plain_md(clean(row['text']))}")
                n += 1
        L.append("")
    if P["extra"]: L += ["## Notes from us", ""] + [x if x.startswith(("- ", "* ")) else x for x in P["extra"]] + [""]
    if P["diary"]:
        L += ["## Cook diary", ""]
        for d in P["diary"]:
            bits = [_date(d["date"]), d["who"]] + ([f'{float(d["rating"]):g}/5'] if d["rating"] else [])
            L.append(f'- {", ".join(bits)}' + (f': {plain_md(d["text"])}' if d["text"] else ""))
        L.append("")
    L += [f"Page: {url}", f"Kitchen: {BASE}/", ""]
    return "\n".join(L)

def recipe_page(r, P):
    slug, title = r["slug"], r["title"]
    url = f"{BASE}/r/{slug}"
    facts = " · ".join(_facts(r))
    desc_src = plain_md(P["intro"]) or (("Ingredients: " + ", ".join(plain_md(t) for t, _ in P["ings"])) if P["ings"] else title)
    desc = (" ".join(x for x in [P["credit"] + "." if P["credit"] else "", facts + ".", desc_src] if x))
    desc = desc if len(desc) <= 200 else desc[:197].rsplit(" ", 1)[0] + "..."
    img = f'{BASE}/{r["photo"]}' if r["photo"] else f"{BASE}/og.jpg"
    credit = ""
    if P["credit"]:
        credit = f'<p class=credit><a href="{E(P["credit_url"])}" rel=noopener>{E(P["credit"])}</a></p>' if P["credit_url"] else f'<p class=credit>{E(P["credit"])}</p>'
    ld = {"@context": "https://schema.org", "@type": "Recipe", "name": title, "url": url, "image": img,
          "recipeIngredient": [plain_md(t) for t, _ in P["ings"]],
          "recipeInstructions": [{"@type": "HowToStep", "text": plain_md(clean(s))} for s in P["steps"]],
          "recipeCategory": r["type"], "keywords": ", ".join(r["tags"])}
    if P["credit"]: ld["author"] = {"@type": "Person", "name": re.sub(r"^By ", "", P["credit"])}
    if r["serves"]: ld["recipeYield"] = str(r["serves"])
    if r["time_minutes"]: ld["totalTime"] = f'PT{r["time_minutes"]}M'
    if P["intro"]: ld["description"] = plain_md(P["intro"])
    ldj = json.dumps(ld, ensure_ascii=False).replace("</", "<\\/")
    body = [f'<nav><a href="/">← Crews &amp; Anna\'s Kitchen</a> · <a href="/r/{E(slug)}.md">Markdown</a> · <a href="/week/">What’s Cooking</a> · <a href="/cocktails/">Cocktails</a></nav>',
            f"<h1>{E(title)}</h1>", credit, f"<div class=facts>{facts_html(r)}</div>", wkbtn(slug), share_btn(r)]
    if r["photo"]: body.append(f'<img class=hero src="/{E(r["photo"])}" alt="{E(title)}">')
    if P["intro"]: body.append(f"<p>{inline(P['intro'])}</p>")
    if P["ings"]:
        chunks, cur = ["<h2>Ingredients</h2>", srv_box(r), "<div data-scale=ing>"], []
        for row in P["ing_rows"]:
            if row["type"] == "heading":
                if cur:
                    chunks.append("<ul>" + "".join(cur) + "</ul>"); cur = []
                chunks.append(f"<h3>{inline(row['text'])}</h3>")
            else:
                cur.append(f"<li>{inline(row['text'])}</li>")
        if cur:
            chunks.append("<ul>" + "".join(cur) + "</ul>")
        body.append("".join(chunks) + "</div>")
    if P["steps"]:
        chunks, cur, n = [f'<h2>{"Method" if r["type"] in DRINK else "Steps"}</h2>', "<div data-scale=step>"], [], 1
        def step_li(s):
            html = re.sub(r"</?div>", "", step_html(s))
            return html.replace("</b>", "</b> ", 1) if s.startswith("**") else html
        for row in P["step_rows"]:
            if row["type"] == "heading":
                if cur:
                    start = n - len(cur)
                    chunks.append((f'<ol start="{start}">' if start != 1 else "<ol>") + "".join(cur) + "</ol>"); cur = []
                chunks.append(f"<h3>{inline(row['text'])}</h3>")
            else:
                cur.append(step_li(row["text"])); n += 1
        if cur:
            start = n - len(cur)
            chunks.append((f'<ol start="{start}">' if start != 1 else "<ol>") + "".join(cur) + "</ol>")
        body.append("".join(chunks) + "</div>")
    if P["extra"]: body.append("<h2>Notes from us</h2>" + md_block(P["extra"]))
    body.append("<h2>Cook diary</h2>")
    if P["diary"]:
        items = []
        for d in P["diary"]:
            bits = [_date(d["date"]), d["who"]] + ([f'{float(d["rating"]):g}/5'] if d["rating"] else [])
            items.append(f'<li><b>{E(", ".join(bits))}</b>' + (f": {inline(d['text'])}" if d["text"] else "")
                         + (f'<img src="/{E(d["photo"])}" alt="" loading=lazy>' if d["photo"] else "") + "</li>")
        body.append("<ul class=diary>" + "".join(items) + "</ul>")
    else: body.append("<p>Not cooked yet.</p>")
    body.append(cook_form(r, hidden=True))   # same form + /api/cook as the home page; cook.js shows it, so no-JS readers see a plain page
    body.append(ask_form(r, hidden=True))    # same Ask about this box as the home page view; cook.js shows it and handles sign-in
    t, dsc = E(title), E(desc)
    return f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>{t} · Crews &amp; Anna's Kitchen</title><meta name=description content="{dsc}"><link rel=canonical href="{url}">
<link rel=alternate type="text/markdown" href="/r/{E(slug)}.md">{RSS}<meta name=theme-color content="#7f9a7a">
<meta property="og:type" content="article"><meta property="og:site_name" content="Crews &amp; Anna's Kitchen"><meta property="og:title" content="{t}"><meta property="og:description" content="{dsc}"><meta property="og:url" content="{url}"><meta property="og:image" content="{E(img)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{t}"><meta name="twitter:description" content="{dsc}"><meta name="twitter:image" content="{E(img)}">
<link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png"><style>{PAGE_CSS}{WKCSS}{SHARECSS}{SRVCSS}{cook_css()}</style>
<script type="application/ld+json">{ldj}</script></head>
<body><main>
{chr(10).join(x for x in body if x)}
</main><footer>From <a href="/">Crews &amp; Anna's Kitchen</a>. <a href="/follow">Follow along</a>. Plain text: <a href="/r/{E(slug)}.md">/r/{E(slug)}.md</a> · all recipes: <a href="/recipes.json">/recipes.json</a></footer><script src="/cook.js" defer></script><script src="/week-btn.js" defer></script><script src="/share.js" defer></script><script src="/servings.js" defer></script></body></html>'''

def cook_js():
    """/cook.js: app.js's shared sign-in block, its Cooked it block and its Ask about this block, unchanged, so /r/<slug> pages
    log cooks and ask questions through the same code, endpoints and sign-in as the home page (no second implementation)."""
    js = (SITE / "app.js").read_text()
    return js[js.index("// ---- Sign-in"):]

_COOK_CSS = None
def cook_css():
    """The Cooked it and Ask about this form rules from style.css (plus color variables and sign-in pills), for the plain /r/<slug> pages."""
    global _COOK_CSS
    if _COOK_CSS is None:
        keys = (":root{", ".cook", ".rate", ".pv{", ".gsi", "signrow", ".sbtn", ".gsiover", ".b1", ".b2", "form.askr", ".askrow", ".askans", ".hand{")
        rows = [l for l in (SITE / "style.css").read_text().splitlines() if l.startswith(keys) or any(k in l for k in keys[1:-1])]
        _COOK_CSS = "\n".join(l for l in rows if not l.startswith((".addcard", ".addr", ".addback"))) + "\n.cook,.cook *{box-sizing:border-box}"
    return _COOK_CSS

def static_pages(live, out):
    rdir = out / "r"; shutil.rmtree(rdir, ignore_errors=True); rdir.mkdir(parents=True)
    shutil.copy2(SITE / "caveat.woff2", out / "caveat.woff2"); shutil.copy2(SITE / "week-btn.js", out / "week-btn.js"); shutil.copy2(SITE / "share.js", out / "share.js")
    (out / "cook.js").write_text(cook_js())
    if (SITE / "sync-groceries.shortcut").exists(): shutil.copy2(SITE / "sync-groceries.shortcut", out / "sync-groceries.shortcut")   # signed Shortcut, source in _system/shortcuts/
    for r in live:
        P = recipe_parts(r)
        (rdir / f'{r["slug"]}.html').write_text(recipe_page(r, P))
        (rdir / f'{r["slug"]}.md').write_text(recipe_md(r, P))
    by = sorted(live, key=lambda r: r["title"].lower())
    food = [r for r in by if r["type"] not in DRINK]; bar = [r for r in by if r["type"] in DRINK]
    li = lambda rs: "<ul>" + "".join(f'<li><a href="/r/{E(r["slug"])}">{E(r["title"])}</a>{wkbtn(r["slug"], True)}</li>' for r in rs) + "</ul>"
    (rdir / "index.html").write_text(f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>All recipes · Crews &amp; Anna's Kitchen</title><meta name=description content="Every recipe and cocktail in Crews &amp; Anna's Kitchen as a plain page."><link rel=canonical href="{BASE}/r/">{RSS}<style>{PAGE_CSS}{WKCSS}</style></head>
<body><main><nav><a href="/">← Crews &amp; Anna's Kitchen</a> · <a href="/cocktails/">Cocktails</a> · <a href="/follow">Follow along</a></nav><h1>All recipes</h1><p class=meta><a href="#recipes">{len(food)} recipes</a> and <a href="/cocktails/">{len(bar)} cocktails</a>. Each page has a plain markdown copy at the same address plus .md.</p>
<h2 id=recipes>Recipes</h2>{li(food)}<h2 id=cocktails>Cocktails</h2>{li(bar)}</main><script src="/week-btn.js" defer></script></body></html>''')
    cocktails_page(bar, li, out)
    today = datetime.date.today().isoformat()
    urls = [f"{BASE}/", f"{BASE}/week/", f"{BASE}/plan/", f"{BASE}/r/", f"{BASE}/cocktails/", f"{BASE}/follow", f"{BASE}/thanksgiving-drinks/"] + [f'{BASE}/r/{r["slug"]}' for r in by]
    (out / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                                     + "".join(f"<url><loc>{u}</loc><lastmod>{today}</lastmod></url>\n" for u in urls) + "</urlset>\n")
    (out / "robots.txt").write_text(f"User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: {BASE}/sitemap.xml\n")


# ---- /week/: this week's dinners + grocery list, from plans/ via groceries.py (HTML, /week.md, /week.json)
COCKTAIL_CSS = """main.cf{padding:18px 16px 40px}@media(min-width:600px){main.cf{padding:24px 22px 40px}}
.cf h1{margin-bottom:2px}.cf .lede{color:#4b463e;font-size:16px;margin:4px 0 14px}
.cf .askbox{display:flex;gap:8px;align-items:center;background:#fff;border:1.5px solid #7f9a7a;border-radius:999px;padding:5px 6px 5px 16px;box-shadow:0 0 0 4px #dfe8da}
.cf .askbox input{flex:1;border:0;outline:0;font:inherit;font-size:16px;background:none;min-width:0}
.cfgrp{margin:14px 0 0}.cfgrp h3{font:700 12px -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#7a7266;margin:0 0 6px}
.cfchips{display:flex;flex-wrap:wrap;gap:7px}
.bchip{font:600 14px -apple-system,BlinkMacSystemFont,sans-serif;padding:8px 13px;min-height:38px;border-radius:999px;border:1.5px solid #d5cdb8;background:#fffdf7;color:#2a2723;cursor:pointer}
.bchip i{font-style:normal;font-weight:500;font-size:12px;color:#7a7266;margin-left:5px}
.bchip.on{background:#4f6b4c;border-color:#4f6b4c;color:#fff}.bchip.on i{color:#dfe8da}.bchip.on:before{content:"\\2713\\00a0"}
.bchip:focus-visible,.cfbtn:focus-visible{outline:3px solid #7f9a7a;outline-offset:2px}
#cfmore{margin-top:12px}#cfmore>summary{cursor:pointer;color:#4f6b4c;font:600 14px -apple-system,sans-serif}
.cfbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin:16px 0 4px;padding:10px 12px;background:#f1f5ee;border:1px solid #dfe8da;border-radius:12px}
.cfbar .cfsum{flex:1 1 220px;font-size:14px;color:#2a2723}.cfbar .cfsum small{display:block;color:#7a7266;font-size:13px}
.cfbtn{font:600 14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fffdf7;color:#4f6b4c;border:2px solid #7f9a7a;border-radius:999px;padding:6px 14px;cursor:pointer}
.cfbtn.fill{background:#4f6b4c;border-color:#4f6b4c;color:#fff}
.cf section h2,.cf details h2{margin:24px 0 4px;display:inline-block}.cf h2 small{font:600 15px -apple-system,sans-serif;color:#7a7266}
.cf details#sec-more>summary{cursor:pointer;list-style:none}.cf details#sec-more>summary::-webkit-details-marker{display:none}
.cf details#sec-more:not([open])>summary h2:after{content:" \\25B8";font-size:22px;color:#7f9a7a}
.cfl{list-style:none;padding:0;margin:4px 0 0}.cfl li{padding:8px 0;border-bottom:1px dotted #e1d8c2;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.cfmain{flex:1 1 0;min-width:0}.cfmain>a{display:inline}.cfsub{display:block;font-size:13.5px;line-height:1.4;color:#7a7266;margin-top:1px}
.cfl li[hidden]{display:none}.cfl li>a{font-weight:600;text-decoration:none}.cfl li>a:hover{text-decoration:underline}
.cfneed{font-size:13px;color:#4b463e;background:#f6efe0;border:1px solid #eadfc8;border-radius:999px;padding:1px 10px}
.cfnone{color:#7a7266;margin:18px 0}.cf [hidden]{display:none!important}"""

COCKTAILS_DESC = "Filter our house cocktails by the bottles on your bar. See what you can make now and what is one bottle away."

def cocktails_page(bar, li, out):
    """/cocktails/: the plain alphabetical list (works with no JavaScript) plus a bottle finder. Bottle data is built from each
    cocktail's frontmatter ingredients (bottles.py), so the page never has a second copy of the facts. cocktail-finder.js adds the
    chips, search, Make now / One bottle away sections and shareable ?bottles=a,b&q=text links."""
    import bottles
    data, unknown = bottles.build(bar)
    for u in unknown: print("WARN:", u)
    by_slug = {r["slug"]: r for r in bar}
    for slug, d in data["drinks"].items():
        r = by_slug[slug]
        d["t"] = " ".join([r["title"], " ".join(r.get("ingredients") or []), " ".join(r.get("tags") or []), r.get("spirit") or ""]).lower()
    shutil.copy2(SITE / "cocktail-finder.js", out / "cocktail-finder.js")
    if (SITE / "cocktails-og.png").exists(): shutil.copy2(SITE / "cocktails-og.png", out / "cocktails-og.png")
    chip = lambda b: f'<button type=button class=bchip data-b="{E(b["slug"])}" aria-pressed=false>{E(b["label"])}<i>{b["count"]}</i></button>'
    def group(key, title):
        cs = [b for b in data["bottles"] if b["group"] == key]
        return f'<div class=cfgrp><h3>{E(title)}</h3><div class=cfchips>{"".join(chip(b) for b in cs)}</div></div>' if cs else ""
    g = dict(bottles.GROUPS)
    def sub(r):
        line = data["drinks"].get(r["slug"], {}).get("line", "")
        return f'<span class=cfsub>{E(line)}</span>' if line else ""
    rows = "".join(f'<li data-slug="{E(r["slug"])}"><span class=cfmain><a href="/r/{E(r["slug"])}">{E(r["title"])}</a>{sub(r)}</span>{wkbtn(r["slug"], True)}</li>' for r in bar)
    finder = f"""<div id=finder hidden>
<form class=askbox role=search onsubmit="return false"><input id=cfq type=search enterkeyhint=search autocomplete=off placeholder="Search cocktails or ingredients" aria-label="Search cocktails or ingredients"></form>
<p class=meta style="margin:14px 0 0">Tap the bottles you have.</p>
{group("spirits", g["spirits"])}{group("amari", g["amari"])}
<details id=cfmore><summary>More bottles: liqueurs, wine and beer</summary>{group("liqueurs", g["liqueurs"])}{group("wine", g["wine"])}</details>
<div class=cfbar id=cfbar hidden><div class=cfsum><span id=cfsum></span><small id=cfcount></small></div><button type=button class="cfbtn fill" id=cfcopy>Copy link</button><button type=button class=cfbtn id=cfclear>Clear</button></div>
</div>
<section id=sec-make hidden><h2 class=hand>Make now <small id=n-make></small></h2><p class=meta>Only the bottles you picked. Ice, citrus, bitters, syrups and mixers are assumed.</p><ul class=cfl id=l-make></ul></section>
<section id=sec-one hidden><h2 class=hand>One bottle away <small id=n-one></small></h2><ul class=cfl id=l-one></ul></section>
<details id=sec-more hidden><summary><h2 class=hand>Also uses your bottles <small id=n-more></small></h2></summary><p class=meta>These need two or more other bottles.</p><ul class=cfl id=l-more></ul></details>
<section id=sec-all><h2 class=hand id=cfallh>All cocktails <small id=n-all></small></h2><ul class=cfl id=l-all>{rows}</ul></section>
<p class=cfnone id=cfnone hidden></p>"""
    js_data = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    cdir = out / "cocktails"; shutil.rmtree(cdir, ignore_errors=True); cdir.mkdir(parents=True)
    (cdir / "index.html").write_text(f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Cocktails · Crews &amp; Anna's Kitchen</title><meta name=description content="{COCKTAILS_DESC}"><link rel=canonical href="{BASE}/cocktails/">{RSS}
<meta property="og:type" content="website"><meta property="og:site_name" content="Crews &amp; Anna's Kitchen"><meta property="og:title" content="Cocktails · Crews &amp; Anna's Kitchen"><meta property="og:description" content="{COCKTAILS_DESC}"><meta property="og:url" content="{BASE}/cocktails/">
<meta property="og:image" content="{BASE}/cocktails-og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="The Bar Cart: house cocktails from Crews &amp; Anna's Kitchen, with a photo of a banana bread old fashioned">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Cocktails · Crews &amp; Anna's Kitchen"><meta name="twitter:description" content="{COCKTAILS_DESC}"><meta name="twitter:image" content="{BASE}/cocktails-og.png">
<link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png"><style>{PAGE_CSS}{WKCSS}{COCKTAIL_CSS}</style></head>
<body><main class=cf><nav><a href="/">← Crews &amp; Anna's Kitchen</a> · <a href="/r/">All recipes</a> · <a href="/week/">What’s Cooking</a> · <a href="/follow">Follow along</a></nav><h1>Cocktails</h1><p class=meta>{len(bar)} cocktails. Pick your bottles to see what you can pour. Each page has a plain markdown copy at /r/&lt;slug&gt;.md.</p>
{finder}</main><script>window.COCKTAILS={js_data};</script><script src="/cocktail-finder.js" defer></script><script src="/week-btn.js" defer></script></body></html>''')

def not_found_page(live, out):
    """Cloudflare Pages serves site/404.html with HTTP 404 for missing paths, including nested ones."""
    out = pathlib.Path(out)
    by = sorted(live or [], key=lambda r: r["title"].lower())
    picks = [{"s": r["slug"], "t": r["title"]} for r in by]
    first = by[0] if by else None
    hint_href = f'/r/{E(first["slug"])}' if first else "/r/"
    picks_js = json.dumps(picks, ensure_ascii=False).replace("</", "<\\/")
    css = PAGE_CSS + """
:root{--sage:#7f9a7a;--sage-d:#4f6b4c;--sage-l:#dfe8da;--cream:#fbf6ea;--paper:#fffdf6;--ink:#2a2723;--mute:#7a7266;--line:#e9e1cf}
html{-webkit-text-size-adjust:100%}
.gone{max-width:640px;margin:8vh auto 24px;padding:32px 26px 40px}
.gone nav{font-size:18px}
.gone .code{font-size:18px;letter-spacing:.14em;text-transform:uppercase;margin:18px 0 0}
.gone h1{font-size:clamp(42px,11vw,64px);margin:10px 0 18px;line-height:1.05}
.gone .lede{font-size:22px;line-height:1.5;margin:0 0 28px;color:var(--ink)}
.gone .paths{display:flex;flex-direction:column;gap:16px;margin:0}
.gone .btn{display:flex;align-items:center;justify-content:center;gap:10px;padding:16px 20px;min-height:56px;border:2px solid var(--sage-d);border-radius:16px;text-decoration:none;font-size:20px;font-weight:700;text-align:center;line-height:1.2;background:var(--paper);color:var(--sage-d);box-shadow:4px 4px 0 var(--sage-d);background-image:linear-gradient(90deg,rgba(127,154,122,.12) 50%,transparent 50%),linear-gradient(rgba(127,154,122,.12) 50%,transparent 50%);background-size:14px 14px;transition:transform .08s ease,box-shadow .08s ease}
.gone .btn .ico{font-size:22px;line-height:1;flex:none}
.gone .btn.primary{background:var(--sage-d);background-image:none;color:var(--paper);border-color:var(--sage-d);box-shadow:4px 4px 0 #2c3d2a}
.gone .btn.surprise{border-style:dashed;font-family:Hand,"Bradley Hand",cursive;font-size:24px;font-weight:700;letter-spacing:.2px}
.gone .btn:hover,.gone .btn:focus-visible{background-color:var(--sage-l);outline:2px solid var(--sage-d);outline-offset:3px}
.gone .btn.primary:hover,.gone .btn.primary:focus-visible{background:var(--sage);background-image:none;color:var(--paper)}
.gone .btn:active{transform:translate(4px,4px);box-shadow:0 0 0 var(--sage-d)}
.gone .btn.primary:active{box-shadow:0 0 0 #2c3d2a}
footer{font-size:16px}
@media(min-width:560px){.gone .paths{display:grid;grid-template-columns:1fr 1fr;gap:16px}.gone .btn.primary,.gone .btn.surprise{grid-column:1/-1}}
"""
    html_page = f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Page not found · Crews &amp; Anna's Kitchen</title>
<meta name=robots content="noindex">
<meta name=description content="That page isn&#x27;t in Crews &amp; Anna&#x27;s Kitchen. It may have fallen behind the stove.">
<meta name=theme-color content="#7f9a7a">
<link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png">
<style>{css}</style></head>
<body>
<main class=gone>
<nav><a href="/">Crews &amp; Anna's Kitchen</a></nav>
<p class="meta code">404</p>
<h1>It fell behind the stove</h1>
<p class=lede>We checked under the Dutch oven and behind the spice jars. That page isn't in this kitchen. The rest of the book is still here.</p>
<p class=paths>
<a class="btn primary" href="/"><span class=ico aria-hidden=true>🍳</span> Back to the kitchen</a>
<a class=btn href="/r/"><span class=ico aria-hidden=true>📖</span> All recipes</a>
<a class=btn href="/week/"><span class=ico aria-hidden=true>🥘</span> What’s Cooking</a>
<a class="btn surprise" id=surprise href="{hint_href}"><span class=ico aria-hidden=true>🎲</span> Surprise me</a>
</p>
</main>
<footer>From <a href="/">Crews &amp; Anna's Kitchen</a>.</footer>
<script>
(function(){{
  var picks = {picks_js};
  var a = document.getElementById("surprise");
  if (!a || !picks.length) return;
  var p = picks[Math.floor(Math.random() * picks.length)];
  a.href = "/r/" + encodeURIComponent(p.s);
}})();
</script>
</body></html>
'''
    (out / "404.html").write_text(html_page)


WEEK_CSS = """.meals{list-style:none;padding:0}.wk h2 small{font:15px -apple-system,BlinkMacSystemFont,sans-serif;color:#7a7266}.meals li{margin:8px 0}.meals b{font-family:Hand,cursive;font-size:24px;color:#4f6b4c;font-weight:700}
.gl h3{font-size:14px;letter-spacing:2px;text-transform:uppercase;color:#7f9a7a;margin:18px 0 4px}.gl ul{list-style:none;padding:0;margin:0}
.gl li{padding:6px 0 6px 30px;border-bottom:1px dashed #e9e1cf;position:relative}.gl li:before{content:"";position:absolute;left:4px;top:10px;width:14px;height:14px;border:2px solid #7f9a7a;border-radius:4px}
.staples{color:#7a7266;font-size:15px}.gl label{display:block;cursor:pointer}.gl ul.got span,.gl li.done span{text-decoration:line-through;color:#9a9286}
.gl ul.got li.undone span{text-decoration:none;color:inherit}.gl ul.got li:before{content:"✓";color:#7f9a7a;font-weight:700;text-align:center;line-height:14px}.havemode .gl li:before{display:none}.havemode .gl li{padding-left:4px}
.gl input.have{width:18px;height:18px;margin:0 10px 0 0;vertical-align:-3px;accent-color:#7f9a7a}.havemsg{font-size:13px;color:#7a7266;min-height:1em}
.rmweek{font:600 14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fffdf7;color:#7a7266;border:1px solid #d5cdb8;border-radius:999px;padding:6px 12px;margin-left:8px;cursor:pointer;vertical-align:middle}
.rmweek:hover,.rmweek:focus{color:#4f6b4c;border-color:#7f9a7a;background:#eef3ea}.rmweek:disabled{opacity:.6}
.wkedit{font-size:14px;color:#7a7266;margin:8px 0;min-height:1em}.wkedit .wkmsg{display:inline;margin:0}
.wksign{font:600 14px -apple-system,BlinkMacSystemFont,sans-serif;background:transparent;color:#4f6b4c;border:0;padding:0;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.gsi{display:flex;justify-content:center;margin-top:10px}.gsi:empty{display:none}.gsi .signrow{width:100%}
.signrow{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px;max-width:380px}
@media (max-width:340px){.signrow{grid-template-columns:1fr}}
.signrow .sbtn{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;height:44px;border-radius:999px;border:1.5px solid #5f7f5a;background:#fffdf7;color:#2f3a2c;font:600 15px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;overflow:hidden;white-space:nowrap;padding:0 14px;box-sizing:border-box;width:100%;margin:0;min-width:0;box-shadow:none}
.signrow .sbtn:hover{background:#eef3ea}.sbtn:disabled{opacity:.6}
.gsiover{position:absolute;inset:0;opacity:.001;display:flex;align-items:center;justify-content:center}.gsiover iframe{transform:scale(1.15)}"""
def week_span(starts):
    """'Dec 7 to 13' (or 'Nov 30 to Dec 6'). week-live.js has the same rule."""
    d = datetime.date.fromisoformat(starts); end = d + datetime.timedelta(days=6)
    return f'{d.strftime("%b %-d")} to {end.strftime("%b %-d") if end.month != d.month else end.strftime("%-d")}'

def week_body(g, facts):
    """The live part of /week/: dinners, extras and the grocery list. week-live.js renders the same markup in the
    browser from GET /api/plan, so signed-in phones see changes right away (checked by _system/tests/week-live.test.mjs).
    facts: {slug: "Serves 2 · 25 min · To try"}."""
    meals, extras = [], []
    for m in g["meals"]:
        li = f'<li><b><a href="/r/{E(m["slug"])}">{E(m["title"])}</a></b>{rmbtn(m["slug"], m["title"])}<br><span class=meta>{E(m["night"]) + " · " if m.get("kind") != "extra" else ""}{E(facts.get(m["slug"], ""))}</span></li>'
        (extras if m.get("kind") == "extra" else meals).append(li)
    keys = {i["line"]: i["key"] for i in g["detail"]}
    # Each line gets a hidden 'already have' checkbox; week-btn.js shows them for signed-in cooks (plain list otherwise).
    gli = lambda x: f'<li><label><input type=checkbox class=have data-have="{E(keys.get(x, ""))}" hidden><span>{E(x)}</span></label></li>' if keys.get(x) else f"<li>{E(x)}</li>"
    gl = "".join(f'<h3>{E(sec["section"])}</h3><ul>' + "".join(gli(x) for x in sec["items"]) + "</ul>" for sec in g["sections"]) or "<p>Nothing to buy beyond staples.</p>"
    if g["optional"]: gl += "<h3>optional</h3><ul>" + "".join(gli(x) for x in g["optional"]) + "</ul>"
    if g["have"]: gl += ('<h3>Already have</h3><ul class=got>' + "".join(f'<li><label><input type=checkbox class=have data-have="{E(h["on_hand"])}" checked hidden><span>{E(h["line"])}</span></label></li>' for h in g["have"]) + "</ul>")
    if g.get("in_house"): gl += ('<h3>In the house</h3><ul class=got>' + "".join(f'<li><span>{E(h["line"])}</span></li>' for h in g["in_house"]) + "</ul>")
    body = ['<h2>Dinners</h2><ul class=meals>' + ("".join(meals) or '<li class=none>Nothing planned yet. <a href="/plan/">Plan the week</a></li>') + "</ul>"]
    if extras: body.append('<h2>Also this week <small>bakes, sides, anytime</small></h2><ul class=meals>' + "".join(extras) + "</ul>")
    body.append(f'<h2>Grocery list</h2><p class=havemsg role=status hidden>Check what you already have or just bought. It moves to Already have and goes into the inventory.</p><div class=gl>{gl}</div>')
    if g["staples_assumed"]: body.append(f'<p class=staples>Not on the list because we keep them stocked: {E(", ".join(g["staples_assumed"]))}. Running low? Add them.</p>')
    return "\n".join(body)

def week_facts(live):
    return {r["slug"]: " · ".join(_facts(r)) for r in live}

def week_page(live, out, g=None):
    import groceries
    wdir = out / "week"; shutil.rmtree(wdir, ignore_errors=True); wdir.mkdir(parents=True)
    if g is None: g = groceries.build()
    head = lambda t: f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>{t} · Crews &amp; Anna's Kitchen</title><meta name=description content="What’s Cooking: this week's dinners and grocery list."><link rel=canonical href="{BASE}/week/">
<link rel=alternate type="text/markdown" href="/week.md">{RSS}<meta name=theme-color content="#7f9a7a"><link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png">
<style>{PAGE_CSS}{WEEK_CSS}{WKCSS}.meals li.none{{color:#7a7266}}</style></head>'''
    nav = '<nav><a href="/">← Crews &amp; Anna\'s Kitchen</a> · <a href="/plan/">Plan the week</a> · <a href="/week.md">Markdown</a> · <a href="/week.json">JSON</a> · <a href="/r/">All recipes</a> · <a href="/cocktails/">Cocktails</a> · <a href="/follow">Follow along</a></nav>'
    span = week_span(g["starts"])
    body = [nav, f'<h1>What’s Cooking</h1><p class=meta><span id=wkspan>{E(span)}</span> · dinners for {E(str(g["serves"]))}</p>']
    if g["note"]: body.append(f"<p id=wknote>{inline(plain_md(g['note']))}</p>")
    body.append('<p class=wkedit hidden><button type=button class=wksign>Sign in to edit this week</button> <span class=wkmsg role=status></span></p><div class=gsi></div>')
    body.append('<p class=planlink><a href="/plan/">Plan the week: see what you can cook with what’s in the house</a></p>')
    body.append(f'<div id=wklive data-week="{E(g["week"])}">' + week_body(g, week_facts(live)) + "</div>")
    (wdir / "index.html").write_text(head(f"What’s Cooking, {span}") + "<body><main class=wk>\n" + "\n".join(body)
        + f'\n</main><footer>From <a href="/">Crews &amp; Anna\'s Kitchen</a>. <a href="/follow">Follow along</a>. Plan: <a href="https://github.com/TheYoungCrews/recipes/blob/main/{E(g["plan_file"])}">{E(g["plan_file"])}</a> · plain text: <a href="/week.md">/week.md</a></footer><script src="/cook.js" defer></script><script src="/week-live.js" defer></script><script src="/week-btn.js" defer></script></body></html>')
    (out / "week.md").write_text(groceries.to_md(g, BASE) + f"\nPage: {BASE}/week/\n")
    g2 = {k: v for k, v in g.items() if k != "detail"}
    g2["url"], g2["md_url"] = f"{BASE}/week/", f"{BASE}/week.md"
    g2["items"] = [{"line": i["line"], "short": i["short"], "key": i["key"], "section": i["section"], "optional": i["optional"], "recipes": i["recipes"]} for i in g["detail"]]
    (out / "week.json").write_text(json.dumps(g2, ensure_ascii=False, indent=1))
    (out / "groceries.txt").write_text(groceries.to_txt(g))   # feed for the Sync Groceries Shortcut
    js = re.sub(r"^export ", "", (SITE / "week-live.js").read_text(), flags=re.M)
    (out / "week-live.js").write_text("(function(){\n" + js + "\n})();\n")

def week_data(live, root):
    """What week-live.js needs to build the grocery list in the browser (the "grocery" key of /plan.json):
    every recipe's Our version checklist, staples, inventory and short-name overrides, read the same way groceries.py reads them."""
    import groceries
    rs = groceries.load_recipes(); facts = week_facts(live)
    recipes = {slug: {"title": fm.get("title", slug), "serves": fm.get("serves", ""), "time_minutes": fm.get("time_minutes", ""),
                      "lines": groceries.checklist(body), "facts": facts.get(slug, "")} for slug, (fm, body) in sorted(rs.items())}
    return {"recipes": recipes, "staples": groceries.staples(), "inventory": groceries.inventory(pathlib.Path(root) / "kitchen/inventory.md"), "names": groceries.grocery_names()}


# ---- /plan/: Plan the week. Groups recipes by what's missing from the house (plan_week.py), saves through /api/plan.
PLAN_CSS = """main.plan{padding:18px 16px 120px}@media(min-width:600px){main.plan{padding:24px 22px 120px}}
.plan h1{margin-bottom:2px}.plan .lede{color:#4b463e;font-size:16px;margin:4px 0 10px}
.pchips{display:flex;gap:8px;overflow-x:auto;padding:4px 0 10px;margin:0 -4px;-webkit-overflow-scrolling:touch}
.pchips .chip{flex:none;font:600 14px -apple-system,BlinkMacSystemFont,sans-serif;padding:8px 14px;border-radius:999px;border:1.5px solid #d5cdb8;background:#fffdf7;color:#2a2723;cursor:pointer}
.pchips .chip.on{background:#4f6b4c;border-color:#4f6b4c;color:#fff}
.pg details>summary{list-style:none;cursor:pointer}.pg details>summary::-webkit-details-marker{display:none}
.pg h2{margin:22px 0 0}.pg h2 small{font:600 15px -apple-system,sans-serif;color:#fff;background:#7f9a7a;border-radius:999px;padding:1px 9px;vertical-align:4px}
.pg summary .meta{margin:2px 0 8px}.pg details:not([open]) summary h2:after{content:" ▸";font-size:22px;color:#7f9a7a}
.pcs{list-style:none;padding:0;margin:0}.pc{background:#fff;border:1px solid #e9e1cf;border-radius:12px;padding:12px 12px 10px;margin:10px 0}
.pc.on{border-color:#7f9a7a;box-shadow:0 0 0 2px rgba(127,154,122,.35)}.pc.none{color:#7a7266;background:none;border-style:dashed}
.pct{display:flex;gap:10px;align-items:flex-start;justify-content:space-between}
.pcn{font-family:Hand,"Bradley Hand",cursive;font-size:25px;line-height:1.05;color:#4f6b4c;text-decoration:none;font-weight:700}
.pc .wkbtn{flex:none;font-size:14px;padding:6px 12px}.pc .meta{font-size:13px;margin-top:2px}.inwk{color:#4f6b4c}
.need{font-size:14px;margin-top:6px;color:#4b463e}.need span{display:inline-block;background:#f6efe0;border:1px solid #eadfc8;border-radius:999px;padding:1px 9px;margin:3px 4px 0 0;font-size:13px}
.need.ok{color:#4f6b4c;font-weight:600}.nudge{font-size:13px;color:#8a5a12;margin-top:4px}.ov{font-size:13px;color:#4f6b4c;margin-top:4px}
.pbar{position:fixed;left:0;right:0;bottom:0;z-index:20;background:#4f6b4c;color:#fff;padding:10px 14px calc(10px + env(safe-area-inset-bottom));display:flex;gap:10px;align-items:center;justify-content:center;box-shadow:0 -4px 14px rgba(0,0,0,.12)}
.pbar button{font:700 15px -apple-system,BlinkMacSystemFont,sans-serif;border-radius:999px;padding:10px 16px;cursor:pointer;border:2px solid #fff}
#bar-open{background:transparent;color:#fff;flex:1;max-width:340px}#bar-open:after{content:" ▴"}
.sheet{position:fixed;left:0;right:0;bottom:0;z-index:30;max-height:82vh;overflow:auto;background:#fffdf6;border-top:2px solid #7f9a7a;border-radius:16px 16px 0 0;padding:14px 18px calc(18px + env(safe-area-inset-bottom));box-shadow:0 -8px 30px rgba(0,0,0,.18)}
@media(min-width:760px){.sheet{left:auto;right:16px;bottom:72px;width:380px;border:2px solid #7f9a7a;border-radius:16px}}
.sheet h2{margin:6px 0 4px;font-size:28px}.sheet ul{list-style:none;padding:0;margin:0}.sheet li{padding:7px 2px;border-bottom:1px dashed #e9e1cf;display:flex;justify-content:space-between;align-items:center;gap:8px}
.sheet li.none{color:#7a7266}.cov{background:#7f9a7a;color:#fff;border-radius:999px;padding:1px 8px;font-size:12px;white-space:nowrap}
.unpick{border:1px solid #d5cdb8;background:#fffdf7;color:#7a7266;border-radius:999px;width:30px;height:30px;font-size:18px;line-height:1;cursor:pointer}
#sheet-close{position:sticky;top:0;float:right;border:none;background:none;font-size:26px;color:#7a7266;cursor:pointer}
.pc .wkbtn.busy{opacity:.7}.toast{position:fixed;left:12px;right:12px;bottom:calc(64px + env(safe-area-inset-bottom));z-index:40;margin:0 auto;max-width:420px;background:#2a2723;color:#fffdf6;border-radius:12px;padding:10px 14px;box-shadow:0 4px 14px rgba(0,0,0,.2)}
.smart{font-size:14px;color:#4f6b4c;margin:8px 0 0;font-weight:600}.offwk{font-size:14px;color:#8a5a12;margin:8px 0 0}
.pmsg{font-size:14px;color:#4b463e;margin:10px 0 0}.inv details>summary{cursor:pointer}.inv h2{display:inline}
.inv h3{font:700 13px -apple-system,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#7f9a7a;margin:16px 0 4px}
.inv ul{list-style:none;padding:0;margin:0}.inv li{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px dashed #e9e1cf;font-size:15px}
.inv li.hot span{font-weight:600}.inv li.gone span{text-decoration:line-through;color:#9a9286}
.useup{flex:none;font:600 13px -apple-system,sans-serif;background:#fffdf7;color:#7a7266;border:1px solid #d5cdb8;border-radius:999px;padding:5px 11px;cursor:pointer}
.signin{margin:6px 0}.signin button{font:600 14px -apple-system,sans-serif;background:#fffdf7;color:#4f6b4c;border:2px solid #7f9a7a;border-radius:999px;padding:7px 14px;cursor:pointer}"""

def plan_page(out, root, live=None):
    """/plan/ and /plan.json. Recipes grouped by what's missing (plan_week.py); each tap saves through POST /api/plan.
    /plan.json also carries "grocery" (week_data) for the live /week/ page."""
    import plan_week
    d = plan_week.build(plan_week.load_items(root), root)
    pdir = out / "plan"; shutil.rmtree(pdir, ignore_errors=True); pdir.mkdir(parents=True)
    (out / "plan.json").write_text(json.dumps({**d, "grocery": week_data(live or [], root)}, ensure_ascii=False))
    js = re.sub(r"^export ", "", (SITE / "plan-week.js").read_text(), flags=re.M)
    (out / "plan-week.js").write_text("(function(){\n" + js + "\n})();\n")
    data = json.dumps(d, ensure_ascii=False).replace("</", "<\\/")
    chips = [("all", "All"), ("quick", "Quick weeknight"), ("favorite", "Favorites"), ("to-try", "To try")]   # meals only, no cocktails
    chip_html = "".join(f'<button type=button class="chip{" on" if k == "all" else ""}" data-f="{k}">{E(t)}</button>' for k, t in chips)
    nav = '<nav><a href="/">← Crews &amp; Anna\'s Kitchen</a> · <a href="/week/">What’s Cooking</a> · <a href="/r/">All recipes</a> · <a href="/cocktails/">Cocktails</a></nav>'
    page = f"""<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Plan the week · Crews &amp; Anna's Kitchen</title><meta name=description content="Plan the week: what we can cook with what's in the house, and what to buy for the rest."><link rel=canonical href="{BASE}/plan/">
<meta name=theme-color content="#7f9a7a"><link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png">
<style>{PAGE_CSS}{WKCSS}{cook_css()}{PLAN_CSS}</style></head>
<body><main class=plan id=plan>{nav}
<h1>Plan the week</h1>
<p class=lede><span id=wk></span>Tap + Add to week and it saves right away. What’s Cooking and the grocery list update on both phones.</p>
<div class=signin id=signin hidden><button type=button id=signin-btn>Sign in to save</button> <span id=signmsg class=wkmsg role=status></span><div class=gsi id=gsi></div></div>
<div class=pchips role=group aria-label="Filter recipes">{chip_html}</div>
<div id=groups><p class=meta>Loading recipes...</p></div>
<section class=inv><details><summary><h2>In the house</h2> <small class=meta><span id=invcount>{len(d["inventory"])}</span> items. Tap Used it up when something runs out.</small></summary>
<p id=invmsg class=pmsg role=status hidden></p><div class=gsi id=gsi3></div><div id=inv></div>
<p class=meta>Staples like salt, oil, garlic and spices never count as missing. Edit them in <a href="https://github.com/TheYoungCrews/recipes/blob/main/kitchen/staples.md">kitchen/staples.md</a>.</p></details></section>
<noscript><p>This page needs JavaScript. The plain list of every recipe is at <a href="/r/">/r/</a>.</p></noscript>
</main>
<div class=sheet id=sheet hidden role=dialog aria-label="This week's picks"><button type=button id=sheet-close aria-label=Close>×</button>
<h2>This week</h2><ul id=picks></ul>
<h2>To buy</h2><ul id=buy></ul><p class=smart id=shared hidden></p>
<p class=meta>Every tap is saved. See the dinners and the full grocery list on <a href="/week/">What’s Cooking</a> (the Groceries reminders sync builds from it too).</p></div>
<p id=msg class="pmsg toast" role=status aria-live=polite hidden></p>
<div class=pbar><button type=button id=bar-open aria-expanded=false aria-controls=sheet><span id=bar-count>0 picks · 0 to buy</span></button></div>
<script>window.PLAN={data};</script><script src="/cook.js" defer></script><script src="/plan-week.js" defer></script></body></html>"""
    (pdir / "index.html").write_text(page)


# ---- /follow and /feed.xml: public additions and ratings only (see feed.py)
EXPECT = {
    "both": "One email on Sunday: what we cooked and rated, new recipes and cocktails, and next week's menu. Unsubscribe anytime.",
    "food": "One email on Sunday: the dinners we cooked and rated, new recipes, and next week's menu. Unsubscribe anytime.",
    "cocktails": "One email on Sunday: the drinks we mixed and rated, new cocktails, and what's on the bar next week. Unsubscribe anytime.",
}
OG_DESC = "One email on Sunday evening: what we cooked and rated, new recipes and cocktails, and next week's menu. Pick food, cocktails, or both."
FOLLOW_CSS = """.follow .ask{margin:-46px auto 0;max-width:760px}
.follow .lede{margin:0 0 16px;color:#4b463e;font-size:16px}
.pills{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 8px}
.pills label{flex:1;min-width:88px;text-align:center;font:700 14px/1 -apple-system,sans-serif;padding:10px 12px;border-radius:999px;border:1.5px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer}
.pills input{position:absolute;opacity:0;pointer-events:none}
.pills label:has(input:checked),.pills label.on{background:var(--sage-d);color:#fff;border-color:var(--sage-d)}
.expect{margin:0 0 16px;color:var(--mute);font-size:14px;line-height:1.45}
.askbox button.go{width:auto;padding:0 18px;font:700 15px/38px -apple-system,sans-serif;cursor:pointer}
.hp{position:absolute;left:-9999px;height:0;width:0;opacity:0}
.fmsg{margin:12px 0 0;min-height:1.2em;font-size:14px;color:var(--mute)}
.fmsg.ok{color:var(--sage-d);font:700 26px/1.3 Hand,cursive}
.fmsg.err{color:var(--red);font-weight:600}
#followform.done .askbox,#followform.done .pills{display:none}
#followform.done .expect{display:none}
.follow .grid{margin-top:10px}
.card .note{margin:0;color:#4b463e;font-size:13px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.rssq{text-align:center;margin:28px 0 0;font-size:12px;color:var(--mute)}
.rssq a{color:var(--mute);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px}
"""
FOLLOW_JS = r"""
(function(){
  var form = document.getElementById("followform");
  if (!form) return;
  var expect = document.getElementById("expect");
  var msg = document.getElementById("fmsg");
  var interestOf = function(){ var el = form.querySelector("input[name=interest]:checked"); return (el && el.value) || "both"; };
  var textFor = function(v){ return expect.getAttribute("data-" + v) || expect.getAttribute("data-both"); };
  var paint = function(){ expect.textContent = textFor(interestOf()); };
  form.addEventListener("change", paint);
  paint();
  var params = new URLSearchParams(location.search);
  if (params.get("ok")) {
    form.classList.add("done");
    msg.className = "fmsg ok";
    msg.textContent = "You're in. " + textFor(params.get("interest") || "both");
    return;
  }
  if (params.get("err") === "email") { msg.className = "fmsg err"; msg.textContent = "That email doesn't look right."; }
  if (params.get("err") === "slow") { msg.className = "fmsg err"; msg.textContent = "Give it a minute, then try again."; }
  form.addEventListener("submit", async function(e){
    e.preventDefault();
    msg.textContent = ""; msg.className = "fmsg";
    var fd = new FormData(form);
    var body = { email: fd.get("email"), interest: fd.get("interest") || "both", website: fd.get("website") || "" };
    var btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      var r = await fetch("/api/follow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      var d = await r.json().catch(function(){ return {}; });
      if (r.ok && d.ok) {
        form.classList.add("done");
        msg.className = "fmsg ok";
        msg.textContent = (d.already ? "You're already on the list. " : "You're in. ") + textFor(body.interest);
      } else {
        msg.className = "fmsg err";
        msg.textContent = d.error || "Something went wrong. Try again in a minute.";
        btn.disabled = false;
      }
    } catch (err) {
      msg.className = "fmsg err";
      msg.textContent = "Something went wrong. Try again in a minute.";
      btn.disabled = false;
    }
  });
})();
"""

def kitchen_css():
    """Home-page CSS with the Hand font inlined, paths fixed for pages other than /."""
    css = (SITE / "style.css").read_text().replace("/*FONT*/", base64.b64encode((SITE / "caveat.woff2").read_bytes()).decode())
    return css.replace("url(tablecloth.jpg)", "url(/tablecloth.jpg)")

def follow_page(live, out):
    """Write /feed.xml, /follow and the follow Open Graph image."""
    import feed
    ev = feed.events(live)
    (out / "feed.xml").write_text(feed.rss(ev), encoding="utf-8")
    og = SITE / "follow-og.png"
    if og.exists():
        shutil.copy2(og, out / "follow-og.png")
    fdir = out / "follow"
    shutil.rmtree(fdir, ignore_errors=True)
    fdir.mkdir(parents=True)
    cards = []
    for e in ev[:8]:
        name = e.get("dish") or e["title"]
        ph = (f'<div class=ph style="background-image:url(/{E(e["photo"])})" role=img aria-label="{E(name)}"></div>'
              if e.get("photo") else f'<div class="ph ging"><span class=hand>{E(name)}</span></div>')
        badge = "Rated" if e["kind"] == "rated" else "Added"
        st = stars(e["rating"]) if e.get("rating") else ""
        note = f'<p class=note>{E(e["note"])}</p>' if e.get("note") and e["kind"] == "rated" else ""
        cat = "cocktail" if e.get("category") == "cocktails" else "recipe"
        heading = f'<h3 class="tt hand">{E(name)}</h3>' if e.get("photo") else f'<h3 class=sr>{E(name)}</h3>'
        cards.append(
            f'<a class=card href="/r/{E(e["slug"])}">'
            f'<span class=stamp>{badge}</span>{ph}<div class=bd>'
            f'{heading}'
            f'<div class=tags><span class=tag>{E(badge.lower())}</span><span class=tag>{cat}</span></div>'
            f'{note}<div class=meta><span>{E(_date(e["date"].isoformat()))}</span>{st}</div></div></a>'
        )
    og_title = "Follow along with Crews & Anna's kitchen"
    css = kitchen_css() + FOLLOW_CSS
    xe = lambda s: html.escape(s, False)
    t, d, u, img = xe(og_title), xe(OG_DESC), f"{BASE}/follow", f"{BASE}/follow-og.png"
    html_page = f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{t}</title>
<meta name=description content="{d}">
<link rel=canonical href="{u}">{RSS}
<meta name=theme-color content="#7f9a7a">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:url" content="{u}">
<meta property="og:type" content="website">
<meta property="og:image" content="{img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{t}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}">
<meta name="twitter:image" content="{img}">
<link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png">
<style>{css}</style></head>
<body class=follow>
<header class=banner><div class=x2box><div class=x2tab><div class=x2lbl><h1 class=hand>Crews &amp; Anna's Kitchen</h1></div></div><div class=x2lip></div>
<p class=x2sub><a href="/">the kitchen</a> · <a href="/r/">all recipes</a> · <a href="/cocktails/">cocktails</a></p></div></header>
<section><div class=wrap>
<form id=followform class="sheet ask" method="post" action="/api/follow">
<h1 class=hand>Follow along with Crews &amp; Anna's kitchen</h1>
<p class=lede>One email on Sunday evening: what we cooked, what's new, and what's on the menu next week.</p>
<div class=pills role=radiogroup aria-label="What to follow">
<label><input type=radio name=interest value=food> Food</label>
<label><input type=radio name=interest value=cocktails> Cocktails</label>
<label><input type=radio name=interest value=both checked> Both</label>
</div>
<p class=expect id=expect data-both="{xe(EXPECT['both'])}" data-food="{xe(EXPECT['food'])}" data-cocktails="{xe(EXPECT['cocktails'])}">{xe(EXPECT['both'])}</p>
<div class=askbox>
<input type=email name=email autocomplete=email inputmode=email required placeholder="Your email" aria-label="Your email">
<input class=hp type=text name=website tabindex=-1 autocomplete=off aria-hidden=true>
<button class=go type=submit>Follow</button>
</div>
<p class=fmsg id=fmsg role=status></p>
</form>
<h2 class=hand>Recently <small>what's new</small></h2>
{('<div class=grid>' + ''.join(cards) + '</div>') if cards else '<p class=nores>Nothing to show yet.</p>'}
<p class=rssq><a href="/feed.xml">RSS feed</a></p>
<footer>made at home <span class=heart>♥</span> · <a href="/">Crews &amp; Anna's Kitchen</a></footer>
</div></section>
<script>{FOLLOW_JS}</script>
</body></html>'''
    (fdir / "index.html").write_text(html_page)


# ---- /thanksgiving-drinks/: a one-day drinks menu for family, plus the share image
THANKS_CSS = """@font-face{font-family:Display;src:url(/thanksgiving-drinks/fonts/bodoni-moda-latin.woff2) format("woff2");font-weight:400 900;font-style:normal;font-display:swap}
@font-face{font-family:Display;src:url(/thanksgiving-drinks/fonts/bodoni-moda-italic-latin.woff2) format("woff2");font-weight:500;font-style:italic;font-display:swap}
@font-face{font-family:Text;src:url(/thanksgiving-drinks/fonts/libre-caslon-text-400-latin.woff2) format("woff2");font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:Text;src:url(/thanksgiving-drinks/fonts/libre-caslon-text-400-italic-latin.woff2) format("woff2");font-weight:400;font-style:italic;font-display:swap}
@font-face{font-family:Text;src:url(/thanksgiving-drinks/fonts/libre-caslon-text-700-latin.woff2) format("woff2");font-weight:700;font-style:normal;font-display:swap}
.thanks{margin:0;min-height:100vh;font:18px/1.3 Text,"Libre Caslon Text","Times New Roman",Georgia,serif;color:#2b1d12;background:#EEE1C6}
.thanks .top{max-width:720px;margin:0 auto;padding:12px 16px 0;display:flex;justify-content:space-between;align-items:baseline;gap:16px}
.thanks nav.tnav{color:#7d5a12;font-size:14px;font-family:Text,serif}
.thanks nav.tnav a{color:#7d5a12;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px}
.thanks .date{font-family:Text,serif;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#7d5a12;opacity:.9;white-space:nowrap}
.thanks .card{position:relative;isolation:isolate;max-width:760px;margin:0 auto;padding:6% 4% 12%;background-color:#EEE1C6;text-align:center}
.thanks .card:before,.thanks .card:after{content:"";position:absolute;left:0;right:0;z-index:-1;pointer-events:none}
.thanks .card:before{top:0;height:100%;background:url(/thanksgiving-drinks/bg.jpg) top center / 100% auto no-repeat}
.thanks .card:after{bottom:0;height:28%;background:url(/thanksgiving-drinks/bg.jpg) bottom center / 100% auto no-repeat;-webkit-mask-image:linear-gradient(to top,#000 70%,transparent);mask-image:linear-gradient(to top,#000 70%,transparent)}
.thanks .panel{position:relative;background:#EEE1C6;border:2px solid #8a6516;padding:22px 18px 20px;text-align:center;container-type:inline-size;container-name:menu}
.thanks .titles{text-align:center;padding:0}
.thanks h1{font-family:Display,"Bodoni Moda",Georgia,serif;font-weight:700;font-optical-sizing:auto;font-size:clamp(40px,12.5cqi,92px);line-height:1.08;text-align:center;color:#8a6516;margin:0;letter-spacing:0.01em;max-width:100%}
.thanks .sub{font-family:Display,"Bodoni Moda",Georgia,serif;font-style:italic;font-weight:600;font-optical-sizing:auto;font-size:clamp(22px,5.2cqi,40px);line-height:1.2;text-align:center;color:#8a6516;margin:12px 0 0;letter-spacing:0.03em}
.thanks .rule{width:160px;height:2px;border:0;margin:12px auto 0;background:#7d5a12}
.thanks .body{padding:0;display:flex;flex-direction:column;gap:0}
.thanks section{margin:0;padding-top:52px}.thanks .body>section:first-child{padding-top:52px}
.thanks .lbl{font-family:Text,serif;font-size:clamp(16px,3.4vw,30px);font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#7d5a12;margin:0 0 18px;line-height:1.2}
.thanks .item{margin:0 0 28px}.thanks .item:last-child{margin-bottom:0}
.thanks .name{font-family:Text,"Libre Caslon Text",Georgia,serif;font-weight:400;font-size:clamp(30px,6.4vw,52px);line-height:1.2;color:#2b1d12;margin:0;letter-spacing:0.02em}
.thanks a.name{color:#2b1d12;text-decoration:underline;text-decoration-style:dotted;text-decoration-color:#7d5a12;text-underline-offset:5px}
.thanks a.name:hover,.thanks a.name:focus-visible{color:#7d5a12}
.thanks .note{font-family:Text,serif;font-size:clamp(20px,4vw,32px);line-height:1.25;color:#3d2b1c;margin:10px 0 0;letter-spacing:0.01em}
.thanks .wgrid{display:grid;grid-template-columns:1fr 1fr;gap:28px 20px;width:100%}.thanks .wines .item{margin:0}.thanks .wines .item:last-child{margin-bottom:0}
.thanks .wines .name{font-size:clamp(24px,5.2vw,46px)}
.thanks .welcome{font-family:Text,serif;font-size:clamp(18px,3.6vw,30px);font-style:italic;color:#3d2b1c;margin:16px 0 0;letter-spacing:0.02em;line-height:1.25}
.thanks .split{display:grid;grid-template-columns:1fr 1fr;gap:4px 28px;margin:0;padding-top:52px}.thanks .split section{padding-top:0}.thanks .split .lbl{font-size:clamp(16px,3.4vw,30px);margin:0 0 18px}.thanks .split .name{font-size:clamp(24px,4.8vw,40px)}.thanks .split .item{margin:0 0 28px}.thanks .split .item:last-child{margin-bottom:0}
.thanks .foot{margin:16px 0 0;font-family:Text,serif;font-size:13px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#7d5a12}
.thanks button.name{background:none;border:0;padding:0;margin:0 auto;width:auto;max-width:100%;display:block;text-align:center;cursor:pointer;color:#2b1d12;text-decoration:underline;text-decoration-style:dotted;text-decoration-color:#7d5a12;text-underline-offset:5px;font:inherit;letter-spacing:inherit}
.thanks button.name:hover,.thanks button.name:focus-visible{color:#7d5a12;outline:0}
html.wine-open,body.wine-open{overflow:hidden;overscroll-behavior:none}
.wmodal{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;padding:12px;overscroll-behavior:none}
.wmodal[hidden]{display:none}
.wmodal-backdrop{position:absolute;inset:0;background:rgba(42,36,26,.45)}
.wmodal-card{position:relative;z-index:1;display:flex;flex-direction:column;width:min(520px,100%);max-height:85vh;max-height:85dvh;overflow:hidden;background:#EEE1C6;color:#2A241A;border:1.5px solid #8a6516;box-shadow:0 18px 50px rgba(42,36,26,.2);padding:0}
.wmodal-head{flex:none;position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px 10px 16px;background:#EEE1C6;border-bottom:1px solid rgba(138,101,22,.35)}
.wmodal-title{font-family:Display,"Bodoni Moda",Georgia,serif;font-weight:700;font-size:clamp(22px,6vw,32px);line-height:1.15;color:#7d5a12;margin:0;flex:1;min-width:0}
.wmodal-x{flex:none;display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:44px;height:44px;min-width:44px;min-height:44px;padding:0;margin:0;border:1px solid #7d5a12;background:#EEE1C6;color:#7d5a12;font:700 28px/1 system-ui,-apple-system,sans-serif;cursor:pointer}
.wmodal-x:hover,.wmodal-x:focus-visible{background:#7d5a12;color:#EEE1C6;outline:0}
.wmodal-body{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:12px 18px 20px}
.wmodal-close-end{display:block;width:100%;min-height:44px;margin:24px 0 0;padding:12px 16px;border:1px solid #7d5a12;background:#7d5a12;color:#EEE1C6;font:700 16px/1 Text,"Libre Caslon Text",serif;letter-spacing:.12em;text-transform:uppercase;cursor:pointer}
.wmodal-close-end:hover,.wmodal-close-end:focus-visible{background:#8a6516;outline:0}
.wmodal-producer{margin:0 0 16px;font-style:italic;color:#3D3428;font-size:16px}
.wmodal-sec{margin:16px 0 0;padding:14px 0 0;border-top:1px solid rgba(176,138,46,.45)}
.wmodal-lbl{margin:0 0 6px;font:700 12px/1.2 Text,"Libre Caslon Text",serif;letter-spacing:.16em;text-transform:uppercase;color:#7d5a12}
.wmodal-sec p{margin:0;font-size:17px;line-height:1.45;color:#2A241A}
.wmodal-stats{margin:0;display:grid;grid-template-columns:repeat(2,1fr);gap:8px 16px}
.wmodal-stat{margin:0}
.wmodal-stat dt{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#7d5a12}
.wmodal-stat dd{margin:2px 0 0;font-size:17px;color:#2A241A}
@media(max-width:720px){.thanks .card{max-width:none;margin:0;padding:9vw 6vw 24vw;min-height:100vh}.thanks .top{padding:10px 14px 0}.thanks .panel{padding:16px 12px 14px}.thanks .split{gap:4px 10px}.wmodal{padding:8px;align-items:center}.wmodal-card{max-height:85vh;max-height:85dvh}}
@media(min-width:800px){.thanks{background:#E4D6B4;padding:0 16px 48px}.thanks .card{margin-top:8px;max-width:760px;box-shadow:0 16px 48px rgba(80,60,30,.14)}.thanks .top{max-width:760px;padding-top:22px}}
@media(min-width:740px) and (max-width:920px) and (orientation:portrait){
.thanks{padding:0 16px 28px}
.thanks .top{max-width:680px;padding-top:14px}
.thanks .card{max-width:680px;margin-top:6px;padding:4% 5% 8%}
.thanks .panel{padding:18px 16px 16px}
.thanks .sub{margin-top:10px}
.thanks .rule{margin:10px auto 0}
.thanks section{padding-top:22px}.thanks .body>section:first-child{padding-top:20px}
.thanks .lbl{margin:0 0 10px;font-size:clamp(14px,2.4cqi,22px)}
.thanks .item{margin:0 0 16px}
.thanks .name{font-size:clamp(26px,5.6cqi,40px)}
.thanks .note{font-size:clamp(16px,3.2cqi,22px);margin-top:6px}
.thanks .wines .name{font-size:clamp(18px,4cqi,28px)}
.thanks .wgrid{gap:10px 12px}
.thanks .welcome{font-size:clamp(16px,3cqi,22px);margin-top:10px}
.thanks .split{padding-top:22px;gap:4px 20px}
.thanks .split .lbl{margin:0 0 10px}
.thanks .split .name{font-size:clamp(22px,4.4cqi,32px)}
.thanks .split .item{margin:0 0 12px}
.thanks .foot{margin-top:12px}
}
@media(min-width:900px) and (max-height:900px) and (orientation:landscape){
.thanks{padding:0 16px 12px;min-height:100svh;min-height:100dvh}
.thanks .top{max-width:1100px;padding:6px 16px 0}
.thanks nav.tnav{font-size:13px}
.thanks .card{max-width:1100px;margin-top:4px;padding:1.6% 2.4% 2.2%;box-shadow:0 10px 32px rgba(80,60,30,.12)}
.thanks .panel{padding:10px 22px 10px}
.thanks h1{font-size:clamp(44px,8cqi,68px);line-height:1.05}
.thanks .sub{font-size:clamp(20px,3.4cqi,28px);margin-top:4px}
.thanks .rule{margin:6px auto 0;width:120px}
.thanks .body{display:grid;grid-template-columns:1.12fr 1fr;column-gap:32px;align-items:start}
.thanks .sigs{grid-column:1;grid-row:1/3;padding-top:12px}
.thanks .wines{grid-column:2;grid-row:1;padding-top:12px}
.thanks .split{grid-column:2;grid-row:2;padding-top:16px;gap:4px 20px}
.thanks section{padding-top:12px}
.thanks .lbl{margin:0 0 6px;font-size:clamp(12px,1.7cqi,16px)}
.thanks .item{margin:0 0 10px}
.thanks .name{font-size:clamp(20px,2.9cqi,28px);line-height:1.15;white-space:nowrap}
.thanks .note{font-size:clamp(13px,1.9cqi,16px);margin-top:2px;line-height:1.25}
.thanks .wgrid{grid-template-columns:1fr;gap:6px}
.thanks .wines .item{margin:0}
.thanks .wines .name{font-size:clamp(18px,2.5cqi,24px);white-space:nowrap}
.thanks .welcome{font-size:clamp(13px,1.8cqi,16px);margin-top:6px}
.thanks .split .lbl{margin:0 0 6px;font-size:clamp(12px,1.7cqi,16px)}
.thanks .split .name{font-size:clamp(18px,2.5cqi,24px);white-space:nowrap}
.thanks .split .item{margin:0 0 6px}
.thanks .foot{margin-top:8px}
}
@media(min-width:1100px) and (max-height:900px) and (orientation:landscape){
.thanks .wgrid{grid-template-columns:1fr 1fr;gap:8px 16px}
}
"""

def thanksgiving_drinks_page(out, src=None):
    """One-off Thanksgiving drinks menu. Not linked from the home header."""
    out = pathlib.Path(out)
    tdir = out / "thanksgiving-drinks"
    shutil.rmtree(tdir, ignore_errors=True)
    tdir.mkdir(parents=True)
    img_src = pathlib.Path(src) if src else SITE / "thanksgiving-drinks.png"
    shutil.copy2(img_src, tdir / "menu.png")
    og = SITE / "thanksgiving-drinks-og.png"
    if og.exists(): shutil.copy2(og, tdir / "og.png")
    bg = SITE / "thanksgiving-drinks-bg.jpg"
    if bg.exists(): shutil.copy2(bg, tdir / "bg.jpg")
    gilded = SITE / "thanksgiving-drinks-gilded.png"
    if gilded.exists(): shutil.copy2(gilded, tdir / "gilded.png")
    fontdest, fontsrc = tdir / "fonts", SITE / "fonts"
    if fontsrc.exists(): shutil.copytree(fontsrc, fontdest, dirs_exist_ok=True)
    wines_src, wines_js = SITE / "thanksgiving-drinks-wines.json", SITE / "thanksgiving-wines.js"
    wines_json = wines_src.read_text() if wines_src.exists() else "{}"
    if wines_src.exists(): shutil.copy2(wines_src, tdir / "wines.json")
    if wines_js.exists(): shutil.copy2(wines_js, tdir / "wines.js")
    title = "Thanksgiving Beverage Menu"
    desc = "A beverage menu for Thanksgiving at the Blind Tiger: batched cocktails, Alton Brown's aged eggnog, wine, and a few zero-proof pours."
    url = f"{BASE}/thanksgiving-drinks/"
    img = f"{BASE}/thanksgiving-drinks/og.png"
    t, d, u, im = E(title), E(desc), E(url), E(img)
    html_page = f'''<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{t} · Crews &amp; Anna's Kitchen</title>
<meta name=description content="{d}">
<link rel=canonical href="{u}">{RSS}
<meta name=theme-color content="#EEE1C6">
<meta property="og:type" content="website"><meta property="og:site_name" content="Crews &amp; Anna's Kitchen">
<meta property="og:title" content="{t}"><meta property="og:description" content="{d}">
<meta property="og:url" content="{u}">
<meta property="og:image" content="{im}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Thanksgiving beverage menu on cream parchment, framed with watercolor greenery">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}"><meta name="twitter:image" content="{im}">
<link rel=icon type=image/png href="/icon-180.png"><link rel=apple-touch-icon href="/icon-180.png">
<style>{THANKS_CSS}</style></head>
<body class=thanks>
<div class=top><nav class=tnav><a href="/">← Crews &amp; Anna's Kitchen</a> · <a href="/cocktails/">Cocktails</a></nav>
<p class=date>Nov 26, 2026</p></div>
<article class=card>
<div class=panel>
<div class=titles>
<h1>Thanksgiving</h1>
<p class=sub>Beverage Menu</p>
</div>
<div class=rule aria-hidden=true></div>
<div class=body>
<section class=sigs>
<p class=lbl>Signature Cocktails</p>
<div class=item>
<a class=name href="/r/freezer-door-spiced-cranberry-paper-plane">Spiced Cranberry Paper Plane</a>
<p class=note>Bourbon, Amaro Nonino, Aperol, lemon, and spiced cranberry syrup.</p>
</div>
<div class=item>
<a class=name href="/r/banana-bread-old-fashioned">Banana Bread Old Fashioned</a>
<p class=note>Rittenhouse rye, banana liqueur, maple, and black walnut bitters.</p>
</div>
<div class=item>
<a class=name href="/r/aged-eggnog">Alton Brown's Aged Eggnog</a>
<p class=note>Aging since October 18.</p>
</div>
<div class=item>
<p class=name>Rosemary Gin Mule</p>
</div>
</section>
<section class=wines>
<p class=lbl>House Wine Selection</p>
<div class=wgrid>
<div class=item><button type=button class="name wine" data-wine="Sonoma Zinfandel" aria-haspopup="dialog">Sonoma Zinfandel</button></div>
<div class=item><button type=button class="name wine" data-wine="Chateauneuf-du-Pape" aria-haspopup="dialog">Châteauneuf-du-Pape</button></div>
<div class=item><button type=button class="name wine" data-wine="Napa Sauvignon Blanc" aria-haspopup="dialog">Napa Sauvignon Blanc</button></div>
<div class=item><p class=name>Napa Cabernet Sauvignon</p></div>
</div>
<p class=welcome>Feel free to bring your own.</p>
</section>
<div class=split>
<section>
<p class=lbl>After dinner</p>
<div class=item><button type=button class="name wine" data-wine="Sauternes" aria-haspopup="dialog">Sauternes</button></div>
<div class=item><p class=name>Espresso</p></div>
</section>
<section>
<p class=lbl>Zero proof</p>
<div class=item><p class=name>Lemonade</p></div>
<div class=item><p class=name>Iced tea</p></div>
</section>
</div>
</div>
<p class=foot>Crews &amp; Anna's Kitchen</p>
</div>
</article>
<div id=wine-modal class=wmodal hidden>
<div class=wmodal-backdrop data-close></div>
<div class=wmodal-card role=dialog aria-modal=true aria-labelledby=wine-modal-title tabindex=-1></div>
</div>
<script type="application/json" id="wine-cards"><!--WINE_CARDS--></script>
<script src="/thanksgiving-drinks/wines.js" defer></script>
</body></html>
'''
    html_page = html_page.replace("<!--WINE_CARDS-->", wines_json)
    (tdir / "index.html").write_text(html_page)
