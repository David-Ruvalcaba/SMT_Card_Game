"""Download the original SMT IV sprites and portraits indexed by Megami Tensei Wiki."""

import argparse
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urlencode, urljoin, urlsplit
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile


API_URL = "https://megatenwiki.com/api.php"
OUTPUT = Path(__file__).resolve().parent / "Sprites"
SPRITES = "Category:Shin Megami Tensei IV Sprites"
GAME_FILES = "Category:Shin Megami Tensei IV Files"
SPRITE_DATABASE = "https://spritedatabase.net/"
CHARACTER_NAMES = (
    "Abbot Hugo", "Ahazuya Mikado", "Akira", "Aquila", "B", "Black Samurai",
    "Burroughs", "Charon", "Commander Hope", "Flynn", "Fujiwara",
    "Goddess of Tokyo", "Hikaru", "Hope", "Hugo", "Isabeau", "Issachar",
    "Jonathan", "K", "Kaga", "Kenji", "Kiyoharu", "Masakado", "Mido",
    "Minako", "Navarre", "Nozomi", "Pluto the Tormentor", "Q", "Red Knight",
    "Rodolfo", "Sister Gabby", "Skins", "Stephen", "Tayama", "Walter",
    "White", "White Samurai",
)


def open_url(url):
    request = Request(url, headers={
        "User-Agent": "SMT4SpriteDownloader/1.0 (personal archive)",
        "Accept": "*/*",
    })
    try:
        return urlopen(request, timeout=30)
    except HTTPError as error:
        if error.headers.get("cf-mitigated") == "challenge":
            raise RuntimeError(f"Cloudflare challenged the request (HTTP {error.code}) for {url}") from error
        raise


def category_files(category):
    params = {
        "action": "query",
        "generator": "categorymembers",
        "gcmtitle": category,
        "gcmtype": "file",
        "gcmlimit": "50",
        "prop": "imageinfo",
        "iiprop": "url|mime|size",
        "format": "json",
        "formatversion": "2",
    }
    continuation = {}
    while True:
        with open_url(f"{API_URL}?{urlencode(params | continuation)}") as response:
            data = json.load(response)
        if "error" in data:
            raise RuntimeError(data["error"].get("info", str(data["error"])))
        yield from data.get("query", {}).get("pages", [])
        continuation = data.get("continue")
        if not continuation:
            break
        time.sleep(0.2)


def folder_for(filename):
    subject = Path(filename).stem.casefold().removeprefix("smt4 ")
    if re.search(r"\bportrait\b", subject):
        return "Characters"
    if any(subject == name.casefold() or subject.startswith(name.casefold() + " ")
           for name in CHARACTER_NAMES):
        return "Characters"
    return "Demons"


def save_image(info, destination):
    size = info["size"]
    if destination.is_file() and destination.stat().st_size == size:
        return False
    with open_url(info["url"]) as response:
        content_type = response.headers.get_content_type()
        if not content_type.startswith("image/") and content_type != "application/octet-stream":
            raise RuntimeError(f"Expected an image, received {content_type}")
        with tempfile.NamedTemporaryFile(dir=destination.parent, suffix=".part", delete=False) as output:
            temporary = Path(output.name)
            try:
                with output:
                    shutil.copyfileobj(response, output)
                if temporary.stat().st_size != size:
                    raise RuntimeError(f"Expected {size} bytes, got {temporary.stat().st_size}")
                temporary.replace(destination)
            finally:
                temporary.unlink(missing_ok=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list", action="store_true", help="Show assignments without downloading.")
    parser.add_argument("--sprites-only", action="store_true", help="Query only the SMT IV Sprites category.")
    parser.add_argument("--sprite-database", action="store_true", help="Use Sprite Database's public downloads.")
    args = parser.parse_args()
    if args.sprite_database:
        return download_sprite_database(args.list)

    try:
        sprites = {page["pageid"]: page for page in category_files(SPRITES)}
        if not sprites:
            raise RuntimeError(f"The API returned no files for {SPRITES}")
        assets = sprites.copy()
        if not args.sprites_only:
            for page in category_files(GAME_FILES):
                title = page["title"].replace("_", " ")
                if re.match(r"File:SMT4 .+\b(?:sprite|portrait)\b", title, re.IGNORECASE):
                    assets[page["pageid"]] = page
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Could not read the wiki's file catalog: {error}", file=sys.stderr)
        return 1

    if not args.list:
        for folder in ("Characters", "Demons"):
            (OUTPUT / folder).mkdir(parents=True, exist_ok=True)

    counts = Counter()
    failures = 0
    for page in sorted(assets.values(), key=lambda entry: entry["title"].casefold()):
        title = page["title"].removeprefix("File:").replace("_", " ")
        folder = folder_for(title)
        filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title).rstrip(" .")
        destination = OUTPUT / folder / filename
        if args.list:
            print(f"{folder}/{filename}")
        else:
            try:
                info, *_ = page.get("imageinfo", [])
                if not info["mime"].startswith("image/"):
                    raise RuntimeError(f"Unexpected MIME type {info['mime']}")
                if save_image(info, destination):
                    print(f"Saved {folder}/{filename}", flush=True)
                    time.sleep(0.2)
            except (OSError, ValueError, RuntimeError) as error:
                print(f"Could not save {title}: {error}", file=sys.stderr)
                failures += 1
                if (isinstance(error, HTTPError) and error.code in (403, 429)
                        or isinstance(error, RuntimeError) and str(error).startswith("Cloudflare")):
                    return 1
                time.sleep(0.2)
                continue
        counts[folder] += 1

    label = "Listed" if args.list else "Available locally"
    print(f"{label}: {counts['Characters']} character and {counts['Demons']} demon files.")
    if failures:
        print(f"{failures} files failed. Rerun to retry them.", file=sys.stderr)
    return int(bool(failures))


def read_url(url):
    with open_url(url) as response:
        return response.read()


def save_database_png(relative_path, data):
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Invalid PNG: {relative_path}")
    destination = OUTPUT / relative_path
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temporary:
        temporary_path = Path(temporary.name)
    try:
        temporary_path.write_bytes(data)
        temporary_path.replace(destination)
    finally:
        temporary_path.unlink(missing_ok=True)


def download_sprite_database(list_only):
    try:
        html = read_url(urljoin(SPRITE_DATABASE, "game/3543")).decode()
    except (OSError, RuntimeError) as error:
        print(f"Could not read Sprite Database: {error}", file=sys.stderr)
        return 1

    counts = Counter()
    failures = 0
    sections = re.split(r"<button[^>]*class='collapsible active category'[^>]*>([^<]+)</button>", html)
    folders = {"Sprites": "Characters", "Portraits": "Characters", "Demon Portraits": "Demons"}
    for section, content in zip(sections[1::2], sections[2::2]):
        folder = folders.get(section)
        if not folder:
            continue
        links = dict.fromkeys(re.findall(r"href='(file/\d+)'", content))
        for link in links:
            try:
                file_page = read_url(urljoin(SPRITE_DATABASE, link)).decode()
                match = re.search(r"href='(files/3ds/3543/[^']+)' download=", file_page)
                if not match:
                    raise ValueError("Published download link missing")
                url = urljoin(SPRITE_DATABASE, quote(match[1], safe="/%"))
                filename = unquote(Path(urlsplit(url).path).name)
                if list_only:
                    print(f"{folder}/{filename}")
                    counts[folder] += 1
                elif filename.lower().endswith(".zip"):
                    with ZipFile(BytesIO(read_url(url))) as archive:
                        for member in archive.infolist():
                            path = Path(member.filename)
                            if path.suffix.lower() != ".png":
                                continue
                            if path.anchor or ".." in path.parts or ":" in member.filename:
                                raise ValueError(f"Invalid archive path: {member.filename}")
                            save_database_png(Path(folder, Path(filename).stem) / path, archive.read(member))
                            counts[folder] += 1
                elif filename.lower().endswith(".png"):
                    save_database_png(Path(folder, filename), read_url(url))
                    counts[folder] += 1
                else:
                    raise ValueError(f"Unexpected download type: {filename}")
                print(f"Processed {folder}/{filename}", flush=True)
            except (OSError, ValueError, RuntimeError, BadZipFile) as error:
                failures += 1
                print(f"Could not process {link}: {error}", file=sys.stderr)
            time.sleep(0.2)
    label = "Downloads listed" if list_only else "PNG files saved"
    print(f"{label}: {counts['Characters']} character and {counts['Demons']} demon.")
    return int(bool(failures) or not all(counts[folder] for folder in ("Characters", "Demons")))


if __name__ == "__main__":
    raise SystemExit(main())
