"""Download freely licensed Wikimedia Commons driver portraits for MS2 (2014 to 2021 + Q4 legends)
and freely licensed CC0 / Public Domain historical team SVGs, recording full attribution.

Strictly enforces free licences (CC BY, CC BY-SA, CC0, Public Domain, OGL). Never uses fair-use images.
Generates both 480 px `.webp` and smaller 320 px `-320.webp` copies to satisfy `ui/tests/portraits.test.ts`.
"""

from __future__ import annotations

import html
import io
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PORTRAITS_DIR = ROOT / "ui" / "public" / "portraits"
PORTRAITS_JSON = ROOT / "ui" / "src" / "data" / "portraits.json"
TEAMS_DIR = ROOT / "ui" / "public" / "teams"
HIST_TEAMS_JSON = ROOT / "ui" / "src" / "features" / "ms2" / "historical-team-logos.json"

API = "https://en.wikipedia.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
UA = {"User-Agent": "PaladinF1Podium/1.0 (ACL-903 student project; aliyousef.aca@gmail.com)"}

# (driverId, ref, Wikipedia article title)
EXTRA_DRIVERS: list[tuple[int, str, str]] = [
    # 2014 to 2021 grid drivers missing from 2022-2024 drivers.json
    (16, "sutil", "Adrian Sutil"),
    (834, "rossi", "Alexander Rossi (racing driver)"),
    (827, "lotterer", "André Lotterer"),
    (841, "giovinazzi", "Antonio Giovinazzi"),
    (843, "brendon_hartley", "Brendon Hartley"),
    (826, "kvyat", "Daniil Kvyat"),
    (821, "gutierrez", "Esteban Gutiérrez"),
    (13, "massa", "Felipe Massa"),
    (831, "nasr", "Felipe Nasr"),
    (851, "aitken", "Jack Aitken"),
    (818, "vergne", "Jean-Éric Vergne"),
    (18, "button", "Jenson Button"),
    (835, "jolyon_palmer", "Jolyon Palmer"),
    (824, "bianchi", "Jules Bianchi"),
    (155, "kobayashi", "Kamui Kobayashi"),
    (8, "raikkonen", "Kimi Räikkönen"),
    (828, "ericsson", "Marcus Ericsson"),
    (820, "chilton", "Max Chilton"),
    (3, "rosberg", "Nico Rosberg"),
    (853, "mazepin", "Nikita Mazepin"),
    (836, "wehrlein", "Pascal Wehrlein"),
    (813, "maldonado", "Pastor Maldonado"),
    (814, "resta", "Paul di Resta"),
    (850, "pietro_fittipaldi", "Pietro Fittipaldi"),
    (837, "haryanto", "Rio Haryanto"),
    (9, "kubica", "Robert Kubica"),
    (833, "merhi", "Roberto Merhi"),
    (154, "grosjean", "Romain Grosjean"),
    (845, "sirotkin", "Sergey Sirotkin"),
    (838, "vandoorne", "Stoffel Vandoorne"),
    (829, "stevens", "Will Stevens"),
    # Q4 Monaco before 2020 + iconic teammates
    (102, "senna", "Ayrton Senna"),
    (117, "prost", "Alain Prost"),
    (403, "phil_hill", "Phil Hill"),
    (222, "scheckter", "Jody Scheckter"),
    (385, "bandini", "Lorenzo Bandini"),
    (200, "mass", "Jochen Mass"),
    (177, "keke_rosberg", "Keke Rosberg"),
    (328, "stewart", "Jackie Stewart"),
    (56, "irvine", "Eddie Irvine"),
    (475, "moss", "Stirling Moss"),
    (30, "michael_schumacher", "Michael Schumacher"),
    (22, "barrichello", "Rubens Barrichello"),
    (17, "webber", "Mark Webber"),
    (14, "coulthard", "David Coulthard"),
    (57, "hakkinen", "Mika Häkkinen"),
]

# Free CC0 Simple Icons & verified Wikimedia Commons PD/CC0 historical team marks
SIMPLE_ICONS_TEAMS: list[tuple[str, str, int, int]] = [
    ("renault", "https://raw.githubusercontent.com/simple-icons/simple-icons/13.21.0/icons/renault.svg", 24, 24),
]

COMMONS_TEAM_CANDIDATES: list[tuple[str, list[str]]] = [
    ("lotus_f1", ["File:Lotus_F1_Team_logo.svg", "File:Lotus_Cars_logo.svg"]),
    ("toro_rosso", ["File:Scuderia_Toro_Rosso_logo.svg"]),
    ("force_india", ["File:Force_India_F1_logo.svg"]),
    ("racing_point", ["File:Racing_Point_F1_Team_logo.svg"]),
    ("caterham", ["File:Caterham_F1_Team_logo.svg", "File:Caterham_Cars_logo.svg"]),
    ("marussia", ["File:Marussia_F1_Team_logo.svg"]),
    ("manor", ["File:Manor_Racing_logo.svg"]),
    ("alphatauri", ["File:Scuderia_AlphaTauri_logo.svg"]),
]


def get(url: str, binary: bool = False):
    last: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                data = r.read()
            time.sleep(0.25)
            return data if binary else json.loads(data.decode("utf-8"))
        except Exception as error:  # noqa: BLE001
            last = error
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"{url}: {last}")


def strip(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text or "")).strip()


def fetch_driver_portrait(ref: str, title: str) -> dict | None:
    q = urllib.parse.urlencode({
        "action": "query",
        "titles": title,
        "prop": "pageimages",
        "piprop": "name",
        "pilicense": "free",
        "redirects": 1,
        "format": "json",
        "formatversion": 2,
    })
    pages = get(f"{API}?{q}").get("query", {}).get("pages", [])
    if not pages:
        return None
    name = pages[0].get("pageimage")
    if not name:
        return None
    q2 = urllib.parse.urlencode({
        "action": "query",
        "titles": f"File:{name}",
        "prop": "imageinfo",
        "iiprop": "url|extmetadata|size",
        "iiurlwidth": 640,
        "format": "json",
        "formatversion": 2,
    })
    pages2 = get(f"{COMMONS}?{q2}").get("query", {}).get("pages", [])
    if not pages2 or not pages2[0].get("imageinfo"):
        return None
    info = pages2[0]["imageinfo"][0]
    meta = info.get("extmetadata", {})
    licence = strip(meta.get("LicenseShortName", {}).get("value", ""))
    if not re.search(r"CC|public domain|PD|CC0|OGL", licence, re.I):
        print(f"  [SKIP] {ref}: non-free licence {licence!r}")
        return None
    dl_url = info.get("thumburl") or info.get("url")
    raw = get(dl_url, binary=True)
    image = Image.open(io.BytesIO(raw)).convert("RGB")
    w, h = image.size

    # Full 480 px WebP
    w480 = 480
    h480 = max(1, round(h * w480 / w))
    img480 = image.resize((w480, h480), Image.LANCZOS)
    full_path = PORTRAITS_DIR / f"{ref}.webp"
    img480.save(full_path, "WEBP", quality=82, method=6)

    # Small 320 px WebP (must be strictly smaller in bytes per portraits.test.ts)
    w320 = 320
    h320 = max(1, round(h * w320 / w))
    img320 = image.resize((w320, h320), Image.LANCZOS)
    small_path = PORTRAITS_DIR / f"{ref}-320.webp"
    q_small = 74
    img320.save(small_path, "WEBP", quality=q_small, method=6)
    while small_path.stat().st_size >= full_path.stat().st_size and q_small > 40:
        q_small -= 10
        img320.save(small_path, "WEBP", quality=q_small, method=6)

    return {
        "file": f"{ref}.webp",
        "width": w480,
        "height": h480,
        "title": title,
        "author": strip(meta.get("Artist", {}).get("value", "")) or "Wikimedia Commons contributor",
        "licence": licence,
        "licenceUrl": strip(meta.get("LicenseUrl", {}).get("value", "")),
        "source": info.get("descriptionurl"),
        "image": name,
        "small": f"{ref}-320.webp",
    }


def fetch_historical_teams() -> list[dict]:
    TEAMS_DIR.mkdir(parents=True, exist_ok=True)
    logos: list[dict] = []

    for ref, url, w, h in SIMPLE_ICONS_TEAMS:
        try:
            raw = get(url, binary=True)
            svg_text = raw.decode("utf-8")
            # Ensure fill="currentColor" or white fill works cleanly on dark canvas
            if "fill=" not in svg_text:
                svg_text = svg_text.replace("<svg ", '<svg fill="#f4f4f2" ', 1)
            (TEAMS_DIR / f"{ref}.svg").write_text(svg_text, encoding="utf-8")
            logos.append({
                "constructor": ref,
                "file": f"{ref}.svg",
                "width": w,
                "height": h,
                "source": url.replace("raw.githubusercontent.com/simple-icons/simple-icons/13.21.0", "github.com/simple-icons/simple-icons/blob/13.21.0"),
                "author": "Simple Icons contributors",
                "licence": "CC0 1.0 (the mark itself is its owner's trademark)",
            })
            print(f"  [TEAM OK] {ref}.svg (Simple Icons CC0)")
        except Exception as err:  # noqa: BLE001
            print(f"  [TEAM ERR] {ref}: {err}")

    for ref, candidates in COMMONS_TEAM_CANDIDATES:
        found = False
        for file_title in candidates:
            try:
                q = urllib.parse.urlencode({
                    "action": "query",
                    "titles": file_title,
                    "prop": "imageinfo",
                    "iiprop": "url|extmetadata|size|mime",
                    "format": "json",
                    "formatversion": 2,
                })
                pages = get(f"{COMMONS}?{q}").get("query", {}).get("pages", [])
                if not pages or pages[0].get("missing") or not pages[0].get("imageinfo"):
                    continue
                info = pages[0]["imageinfo"][0]
                meta = info.get("extmetadata", {})
                licence = strip(meta.get("LicenseShortName", {}).get("value", ""))
                if not re.search(r"public domain|PD|CC0|CC BY", licence, re.I):
                    print(f"  [TEAM SKIP] {ref} ({file_title}): licence {licence!r}")
                    continue
                mime = info.get("mime", "")
                if "svg" in mime:
                    raw = get(info["url"], binary=True)
                    (TEAMS_DIR / f"{ref}.svg").write_bytes(raw)
                    ext = "svg"
                else:
                    raw = get(info["url"], binary=True)
                    img = Image.open(io.BytesIO(raw)).convert("RGBA")
                    img.thumbnail((320, 320), Image.LANCZOS)
                    img.save(TEAMS_DIR / f"{ref}.webp", "WEBP", quality=85, method=6)
                    ext = "webp"
                logos.append({
                    "constructor": ref,
                    "file": f"{ref}.{ext}",
                    "width": int(info.get("width") or 320),
                    "height": int(info.get("height") or 160),
                    "source": info.get("descriptionurl"),
                    "author": strip(meta.get("Artist", {}).get("value", "")) or "Wikimedia Commons",
                    "licence": f"{licence} on Wikimedia Commons (the mark is a trademark)",
                })
                print(f"  [TEAM OK] {ref}.{ext} ({licence})")
                found = True
                break
            except Exception as err:  # noqa: BLE001
                print(f"  [TEAM TRY ERR] {ref} {file_title}: {err}")
        if not found:
            print(f"  [TEAM NONE] {ref}: no verified free/PD file on Commons (keeps 3-letter badge)")

    return logos


def main() -> None:
    PORTRAITS_DIR.mkdir(parents=True, exist_ok=True)
    credits: dict = json.loads(PORTRAITS_JSON.read_text(encoding="utf-8"))
    added = 0
    missing: list[str] = []

    print(f"Starting with {len(credits)} existing portraits...")
    for drv_id, ref, title in EXTRA_DRIVERS:
        if ref in credits and (PORTRAITS_DIR / f"{ref}.webp").exists() and (PORTRAITS_DIR / f"{ref}-320.webp").exists():
            print(f"  [KEEP] {ref} (already present)")
            continue
        try:
            entry = fetch_driver_portrait(ref, title)
            if entry:
                credits[ref] = entry
                added += 1
                print(f"  [OK] id={drv_id} {ref}: {entry['image']} | {entry['licence']}")
            else:
                missing.append(f"{ref} ({title})")
                print(f"  [NONE] id={drv_id} {ref} ({title}): no free Wikipedia pageimage")
        except Exception as err:  # noqa: BLE001
            missing.append(f"{ref} ({title}): {err}")
            print(f"  [ERR] id={drv_id} {ref}: {err}")

    # Sort keys alphabetically to keep JSON diffs clean
    sorted_credits = dict(sorted(credits.items()))
    PORTRAITS_JSON.write_text(json.dumps(sorted_credits, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nPortraits total: {len(sorted_credits)} (+{added} new). Missing free image: {len(missing)}")
    if missing:
        print("Missing:", ", ".join(missing))

    print("\nFetching freely licensed historical team logos...")
    hist_logos = fetch_historical_teams()
    HIST_TEAMS_JSON.write_text(
        json.dumps(
            {
                "contract": "paladin.ms2-historical-logos.v1",
                "about": "Freely licensed CC0 and Public Domain historical Formula 1 constructor marks for 2014 to 2021 MS2 views.",
                "logos": hist_logos,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Historical team logos saved: {len(hist_logos)}")


if __name__ == "__main__":
    main()
