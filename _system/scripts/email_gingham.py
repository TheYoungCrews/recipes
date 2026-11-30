"""Build the repeating gingham tiles used in the Sunday rollup emails.

Matches the site CSS in _system/web/style.css:

  body:  cream #fbf6ea, sage rgba(127,154,122,.10), 28px cells
  .ph.ging cards: white, sage rgba(127,154,122,.28), 18px cells

Each tile is one cell (natural size, so Gmail can repeat it without
background-size). Run: python3 _system/scripts/email_gingham.py
"""
from pathlib import Path
from PIL import Image

WEB = Path(__file__).resolve().parents[1] / "web" / "email"
SAGE = (127, 154, 122)


def composite(base, alpha, size):
    """Two overlapping CSS linear-gradients over a solid base, source-over."""
    img = Image.new("RGBA", (size, size), base + (255,))
    a = int(round(alpha * 255))
    half = size // 2
    horizontal = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    vertical = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # second layer in CSS (horizontal stripes): top half tinted
    for y in range(half):
        for x in range(size):
            horizontal.putpixel((x, y), SAGE + (a,))
    # first layer in CSS (vertical stripes): left half tinted
    for y in range(size):
        for x in range(half):
            vertical.putpixel((x, y), SAGE + (a,))
    out = Image.alpha_composite(img, horizontal)
    out = Image.alpha_composite(out, vertical)
    return out.convert("RGB")


def main():
    WEB.mkdir(parents=True, exist_ok=True)
    page = composite((251, 246, 234), 0.10, 28)  # #fbf6ea
    card = composite((255, 255, 255), 0.28, 18)
    page.save(WEB / "gingham.png", "PNG", optimize=True)
    card.save(WEB / "gingham-card.png", "PNG", optimize=True)
    print(f"wrote {WEB / 'gingham.png'} {page.size}")
    print(f"wrote {WEB / 'gingham-card.png'} {card.size}")


if __name__ == "__main__":
    main()
