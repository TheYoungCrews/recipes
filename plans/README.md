# Weekly plans

One file per week, `YYYY-Www.md` (ISO week, starting Monday). It lists the dinners by recipe slug, rough nights, servings and what's already on hand.

- Format: `_system/SCHEMA.md`, "Weekly plans".
- Grocery list: `python3 _system/scripts/groceries.py` (or `--json`).
- Bakes, sides and anything without a night go in `extras`.
- On the site: https://recipes.crews.fyi/week/ (also /week.md and /week.json).
- Signed in on /week/, tick a grocery line to mark it "already have" (it goes into `on_hand`).
- Signed in on the site, "+ Add to this week" on any recipe adds or removes it here (through `POST /api/plan`, see AGENTS.md section 5).
- Short list for Reminders: https://recipes.crews.fyi/groceries.txt (one generic name per line, `groceries.py --txt`). The "Sync Groceries" Shortcut on Crews's phone reads it and adds what's missing to the shared "Groceries" list. Fix a bad name in `kitchen/grocery-names.md`.
- Plan the week: https://recipes.crews.fyi/plan/ groups every meal recipe (no cocktails) by what's missing from `kitchen/inventory.md`, ignoring `kitchen/staples.md`: Ready to cook, Need 1 to 3 things, Everything else. Picks stack into a To buy list. Each tap saves right away as one `POST /api/plan` add or remove (the same call as "+ Add to What's Cooking"), so this file stays the only plan and two people planning at once never undo each other. The page re-reads `GET /api/plan` on focus and every 10 seconds while open. Matching: `_system/scripts/plan_week.py`; page logic: `_system/web/plan-week.js`.
