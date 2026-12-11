"""Build _system/web/cocktails-og.png (1200x630) for /cocktails/ link previews. Same look as follow_og.py.
Run: python3 _system/scripts/cocktails_og.py"""
import pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps
import follow_og as fo

ROOT = pathlib.Path(__file__).resolve().parents[2]
WEB = ROOT / "_system/web"
W, H = 1200, 630
SAGE, SAGE_D, CREAM, PAPER, INK = "#7f9a7a", "#4f6b4c", "#fbf6ea", "#fffdf6", "#2a2723"
HAND = fo.HAND if pathlib.Path(fo.HAND).exists() else None
SANS, SANS_SB = fo.SANS, fo.SANS_SB
PHOTO = ROOT / "cocktails/photos/banana-bread-old-fashioned-2026-11-26.jpg"

def hand(size):
    f = ImageFont.truetype(HAND, size=size)
    try: f.set_variation_by_axes([700])
    except Exception: pass
    return f

def build(hand_path=None):
    global HAND
    if hand_path: HAND = hand_path
    cloth = fo.crop_cover(WEB / "tablecloth.jpg", W, H).filter(ImageFilter.GaussianBlur(0.4))
    base = Image.blend(cloth, Image.new("RGB", (W, H), CREAM), 0.35).convert("RGBA")
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g = ImageDraw.Draw(grid)
    for x in range(0, W, 28): g.rectangle((x, 0, x + 14, H), fill=(127, 154, 122, 28))
    for y in range(0, H, 28): g.rectangle((0, y, W, y + 14), fill=(127, 154, 122, 18))
    base = Image.alpha_composite(base, grid)

    panel = Image.new("RGBA", (640, 520), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rounded_rectangle((0, 0, 639, 519), 28, fill=(255, 253, 246, 235), outline=(233, 225, 207, 255), width=2)
    pd.rectangle((0, 0, 639, 16), fill=(127, 154, 122, 255))
    base.paste(panel, (56, 56), panel)

    draw = ImageDraw.Draw(base)
    tx = 92
    draw.text((tx, 92), "CREWS & ANNA'S KITCHEN", font=ImageFont.truetype(SANS_SB, 22), fill=SAGE)
    draw.text((tx, 118), "The Bar Cart", font=hand(124), fill=SAGE_D)
    body = ImageFont.truetype(SANS, 33)
    ty = 310
    for line in fo.wrap(draw, "Our house cocktails. Pick the bottles on your bar and see what you can make now, and what is one bottle away.", body, 540):
        draw.text((tx, ty), line, font=body, fill=INK)
        ty += 44
    draw.text((tx, 505), "recipes.crews.fyi/cocktails", font=ImageFont.truetype(SANS_SB, 24), fill=SAGE)

    photo = fo.frame(PHOTO, 360, 360, -5)
    base.paste(photo, (722, 118), photo)

    out = base.convert("RGB")
    dest = WEB / "cocktails-og.png"
    out.save(dest, "PNG", optimize=True)
    print(f"wrote {dest} {out.size}")

if __name__ == "__main__":
    import sys
    build(sys.argv[1] if len(sys.argv) > 1 else "/workspace/cocktails-og/Caveat.ttf")
