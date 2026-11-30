# Email assets

Small public tiles for the Sunday kitchen rollup emails, so the gingham
background works in Gmail (which drops CSS gradients).

- `gingham.png` — 28×28 cream tablecloth, matches the site body
- `gingham-card.png` — 18×18 white card cloth, matches `.ph.ging`

Regenerate with `python3 _system/scripts/email_gingham.py`.
They are copied to `site/email/` on build and served at
`https://recipes.crews.fyi/email/`.
