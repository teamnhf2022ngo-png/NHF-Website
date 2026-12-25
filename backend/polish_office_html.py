"""
One-Time Cleanup Script for NHF Digital Office HTML Pages
Location: backend/polish_office_html.py

Updates all 8 files inside `office/*.html`:
  - Removes browser Supabase & EmailJS SDK tags (all handled securely by Python)
  - Sets theme-color to #0B2C59 & adds noindex/nofollow meta tag
  - Adds favicon-48x48.png link generated from New Logo.png
  - Replaces Pro-only `fa-radar` icon in vault.html with Free `fa-shield-halved`
"""

import re
from pathlib import Path


def polish_file(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    original = text

    # 1. Remove browser-side Supabase & EmailJS script tags
    text = re.sub(
        r'[ \t]*<script[^>]*@supabase/supabase-js[^>]*></script>\r?\n?',
        "",
        text,
    )
    text = re.sub(
        r'[ \t]*<script[^>]*@emailjs/browser[^>]*></script>\r?\n?',
        "",
        text,
    )

    # 2. Update theme-color to Brand Navy (#0B2C59)
    text = text.replace('content="#0f172a"', 'content="#0B2C59"')

    # 3. Add robots noindex/nofollow if not present
    if 'name="robots"' not in text:
        text = text.replace(
            '<meta name="theme-color" content="#0B2C59">',
            '<meta name="theme-color" content="#0B2C59">\n    <meta name="robots" content="noindex, nofollow">',
        )

    # 4. Add 48x48 favicon link if not present
    if "favicon-48x48.png" not in text:
        text = text.replace(
            '<link rel="shortcut icon" href="/favicon.ico">',
            '<link rel="shortcut icon" href="/favicon.ico">\n    <link rel="icon" type="image/png" sizes="48x48" href="/images/favicon-48x48.png">',
        )

    # 5. Replace FA Pro-only icon in vault.html with Free FA 6 icon
    text = text.replace("fa-solid fa-radar", "fa-solid fa-shield-halved")

    if text != original:
        path.write_text(text, encoding="utf-8")
        print(f"  [UPDATED] office/{path.name}")
    else:
        print(f"  [OK]      office/{path.name} (already up to date)")


def main() -> None:
    office_dir = Path(__file__).resolve().parent.parent / "office"
    if not office_dir.exists():
        raise FileNotFoundError(f"Could not find folder: {office_dir}")

    html_files = sorted(office_dir.glob("*.html"))
    print(f"Polishing {len(html_files)} Digital Office HTML pages...")
    for f in html_files:
        polish_file(f)
    print("\nAll Digital Office HTML pages updated cleanly!")


if __name__ == "__main__":
    main()