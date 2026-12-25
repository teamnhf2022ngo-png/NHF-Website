"""
NHF Favicon & App Icon Generator
Reads `images/New Logo.png`, trims excessive empty margins so the logo appears
large, crisp, and legible in browser tabs and Google Search results, and outputs:
  - /favicon.ico (multi-resolution: 16, 32, 48, 64)
  - /images/favicon-16x16.png
  - /images/favicon-32x32.png
  - /images/favicon-48x48.png
  - /images/apple-touch-icon.png (180x180)
  - /images/android-chrome-192x192.png (192x192)
  - /images/android-chrome-512x512.png (512x512)
"""

from pathlib import Path
from PIL import Image, ImageChops, ImageEnhance


def trim_logo_whitespace(img: Image.Image, tolerance: int = 245) -> Image.Image:
    """Auto-crop pure white or transparent outer margin around the logo artwork."""
    rgba = img.convert("RGBA")
    # Composite onto white so both transparent and white margins are detected uniformly
    white_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    composited = Image.alpha_composite(white_bg, rgba).convert("RGB")

    # Mask pixels darker than `tolerance`
    gray = composited.convert("L")
    mask = gray.point(lambda p: 255 if p < tolerance else 0)
    bbox = mask.getbbox()
    if bbox:
        return composited.crop(bbox)
    return composited


def make_square_icon(trimmed_rgb: Image.Image, size: int, padding_ratio: float = 0.06) -> Image.Image:
    """Place trimmed logo onto a pure white square canvas with subtle padding."""
    canvas = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    pad = max(1, int(round(size * padding_ratio)))
    max_inner = size - (2 * pad)

    w, h = trimmed_rgb.size
    scale = min(max_inner / w, max_inner / h)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))

    resized = trimmed_rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)

    # Slight sharpness boost for small tab icons (16px - 48px)
    if size <= 48:
        resized = ImageEnhance.Sharpness(resized).enhance(1.35)

    offset_x = (size - new_w) // 2
    offset_y = (size - new_h) // 2
    canvas.paste(resized.convert("RGBA"), (offset_x, offset_y))
    return canvas


def main():
    # Project root is one level above `backend/`
    project_root = Path(__file__).resolve().parent.parent
    images_dir = project_root / "images"
    logo_path = images_dir / "New Logo.png"

    if not logo_path.exists():
        raise FileNotFoundError(
            f"Could not find '{logo_path}'. Please ensure 'New Logo.png' is inside the 'images' folder."
        )

    print(f"Loading logo from: {logo_path}")
    original = Image.open(logo_path)
    trimmed = trim_logo_whitespace(original)
    print(f"Trimmed artwork size: {trimmed.size[0]}x{trimmed.size[1]}px")

    # 1. Generate PNG icons inside /images/
    png_targets = {
        "favicon-16x16.png": 16,
        "favicon-32x32.png": 32,
        "favicon-48x48.png": 48,
        "apple-touch-icon.png": 180,
        "android-chrome-192x192.png": 192,
        "android-chrome-512x512.png": 512,
    }

    for filename, dim in png_targets.items():
        icon = make_square_icon(trimmed, dim, padding_ratio=0.06)
        out_path = images_dir / filename
        icon.save(out_path, format="PNG", optimize=True)
        print(f"  [OK] Created {out_path.relative_to(project_root)} ({dim}x{dim})")

    # 2. Generate multi-size /favicon.ico in the website root (Google Search requires 48x48 multiple)
    ico_master = make_square_icon(trimmed, 256, padding_ratio=0.06)
    ico_path = project_root / "favicon.ico"
    ico_master.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64)],
    )
    print(f"  [OK] Created {ico_path.relative_to(project_root)} (16, 32, 48, 64px)")
    print("\nAll browser & Google Search favicons generated successfully!")


if __name__ == "__main__":
    main()