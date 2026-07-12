"""
fetch_wiki.py — Fetches Wikipedia page URLs and portrait images for each
politician in list.json and writes them back into the file.

Usage:
    python fetch_wiki.py
"""

import json
import urllib.request
import urllib.parse
import urllib.error
import sys
import time

WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"


def wiki_api(params):
    """Call the Wikipedia API and return the JSON response."""
    params["format"] = "json"
    params["origin"] = "*"
    url = WIKIPEDIA_API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "TheMachiavelliIndex/1.0 "
                "(https://github.com/machiavelli-index; machiavelli@example.com)"
            )
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print(f"  API error: {e}", file=sys.stderr)
        return None


def fetch_wikipedia_data(person_name):
    """
    Search Wikipedia for *person_name* and return a tuple of
    (page_url, image_url).  Returns (None, None) if nothing is found.
    """
    # --- Step 1: search for the best page title ---
    search_params = {
        "action": "query",
        "list": "search",
        "srsearch": person_name,
        "srlimit": 3,
        "srprop": "",
    }
    data = wiki_api(search_params)
    if not data or "query" not in data or not data["query"]["search"]:
        print(f"  No search results found", file=sys.stderr)
        return None, None

    # Prefer an exact title match; fall back to the first result.
    title = None
    for result in data["query"]["search"]:
        if result["title"].lower() == person_name.lower():
            title = result["title"]
            break
    if not title:
        title = data["query"]["search"][0]["title"]

    page_url = (
        "https://en.wikipedia.org/wiki/"
        f"{urllib.parse.quote(title.replace(' ', '_'))}"
    )

    # --- Step 2: grab the page thumbnail (400 px wide) ---
    image_params = {
        "action": "query",
        "titles": title,
        "prop": "pageimages",
        "pithumbsize": 400,
        "pilimit": 1,
    }
    img_data = wiki_api(image_params)
    image_url = None
    if img_data and "query" in img_data and "pages" in img_data["query"]:
        pages = img_data["query"]["pages"]
        for page_id, page_info in pages.items():
            if page_id != "-1" and "thumbnail" in page_info:
                image_url = page_info["thumbnail"]["source"]

    return page_url, image_url


def main():
    filepath = "list.json"

    with open(filepath, "r", encoding="utf-8") as f:
        data = json.load(f)

    for i, person in enumerate(data):
        name = person["politician"]
        print(f"[{i + 1}/{len(data)}] Processing: {name}...")

        page_url, image_url = fetch_wikipedia_data(name)

        person["wikipedia_url"] = page_url
        if page_url:
            print(f"  URL: {page_url}")
        else:
            print(f"  URL: NOT FOUND", file=sys.stderr)

        person["wikipedia_image"] = image_url
        if image_url:
            print(f"  Image: {image_url}")
        else:
            print(f"  Image: NOT FOUND", file=sys.stderr)

        # Be polite to the Wikipedia API — don't hammer it.
        time.sleep(0.5)

    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

    print(f"\nDone! Updated {len(data)} entries in {filepath}")


if __name__ == "__main__":
    main()
