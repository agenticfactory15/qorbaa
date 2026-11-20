"""Build the local city catalog from the GeoNames dump files documented in LOCATIONS.md."""

import csv
from collections import Counter
import gzip
import io
import json
from pathlib import Path
import re
import sys
import subprocess
import unicodedata
from zipfile import ZipFile


source = Path(sys.argv[1])
output = Path(__file__).with_name("locations.json.gz")
arabic = re.compile(r"[\u0621-\u063a\u0641-\u064a]")
saudi_labels = {
    108410: "الرياض",
    105343: "جدة",
    104515: "مكة المكرمة",
    109223: "المدينة المنورة",
    110336: "الدمام",
    107968: "الطائف",
    109323: "الخبر",
    101628: "تبوك",
    110690: "أبها",
    107304: "بريدة",
    106281: "حائل",
    101732: "عنيزة",
    110619: "أبو عريش",
    107744: "بدر",
    108773: "الوجه",
    101760: "السلطانة",
}
saudi_regions = {
    "SA.02": "الباحة", "SA.05": "المدينة المنورة", "SA.06": "المنطقة الشرقية",
    "SA.08": "القصيم", "SA.10": "الرياض", "SA.11": "عسير", "SA.13": "حائل",
    "SA.14": "مكة المكرمة", "SA.15": "الحدود الشمالية", "SA.16": "نجران",
    "SA.17": "جازان", "SA.19": "تبوك", "SA.20": "الجوف",
}
bidi_marks = str.maketrans("", "", "\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069")
active_places = {"PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLG", "PPLL", "PPLR", "STL"}

def dump(name):
    with ZipFile(source / f"{name}.zip") as archive:
        with archive.open(f"{name}.txt") as stream:
            yield from csv.reader(io.TextIOWrapper(stream, encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE)


countries = {}
with (source / "countryInfo.txt").open(encoding="utf-8") as stream:
    for row in csv.reader(stream, delimiter="\t", quoting=csv.QUOTE_NONE):
        if row and not row[0].startswith("#"):
            countries[row[0]] = row[4]

regions = {}
with (source / "admin1CodesASCII.txt").open(encoding="utf-8") as stream:
    for code, name, ascii_name, ident in csv.reader(stream, delimiter="\t"):
        regions[code] = saudi_regions.get(code, name)

cities = {}
for name in ("cities500", "SA"):
    for row in dump(name):
        ident, local, latin, other, _, _, feature_class, feature, country = row[:9]
        if feature_class != "P" or feature not in active_places or country not in countries:
            continue
        ident = int(ident)
        # Keep display/search names compact. GeoNames alternates also contain airport codes and historical aliases.
        alternates = [s for s in other.split(",") if arabic.search(s) and len(s) <= 70 and not re.search(r"[\u067e\u0686\u0698\u06af\u06be\u06cc]", s)]
        label = (saudi_labels.get(ident) or (alternates[0] if alternates else local)).translate(bidi_marks).strip()
        aliases = list(dict.fromkeys(s for s in [latin, local, *alternates[:4]] if s and s != label))
        region = f"{country}.{row[10]}"
        cities[ident] = [ident, country, region if region in regions else "", label, int(row[14]) if row[14] else 0, aliases]

# GeoNames uses separate populated-place and administrative entries for Unaizah.
# Keep one selectable identity while retaining spellings from both entries.
if 100768 in cities and 101732 in cities:
    duplicate = cities.pop(100768)
    city = cities[101732]
    city[5] = list(dict.fromkeys(s for s in [*city[5], duplicate[3], *duplicate[5]] if s != city[3]))

# Precompute comparison keys and display labels so the service can load the snapshot
# without normalizing hundreds of thousands of strings on its first request.
ar_countries = json.loads(subprocess.run(
    ["node", "-e", """const fs = require('node:fs');
const regions = new Intl.DisplayNames('ar', { type: 'region', fallback: 'none' });
const source = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(source).map(
  ([code, name]) => [code, code === 'SA' ? 'السعودية' : regions.of(code) ?? name]))));"""],
    input=json.dumps(countries), text=True, capture_output=True, check=True,
).stdout)
arabic_letters = str.maketrans("أإآٱىةؤئ", "اااايهوي")

def place_key(value):
    folded = "".join(c for c in unicodedata.normalize("NFKD", value) if not unicodedata.category(c).startswith("M"))
    folded = re.sub(r"عبد\s+ال", "عبدال", folded.lower().translate(arabic_letters)).replace("ـ", "")
    return " ".join("".join(c if c.isalnum() else " " for c in folded).split())

def search_keys(*names):
    keys = {}
    for name in names:
        key = place_key(name)
        if key:
            keys[key] = None
            if key.startswith("ال") and len(key) > 3:
                keys[key[2:]] = None
    return list(keys)

def display(name, country):
    return name if country == "SA" else f"{name}، {ar_countries[country]}"

ordered = sorted(cities.values(), key=lambda row: (-row[4], row[0]))
repeated = Counter(place_key(display(name, country)) for _, country, _, name, _, _ in ordered)
seen_labels = set()
records = []
for ident, country, region, name, _, aliases in ordered:
    label = display(name, country)
    if repeated[place_key(label)] > 1 and ident not in saudi_labels:
        label = display(f"{name}، {regions[region]}", country) if region else f"{label} ({ident})"
    if place_key(label) in seen_labels:
        label += f" ({ident})"
    seen_labels.add(place_key(label))
    records.append([ident, country, region, name, label, search_keys(name, *aliases)])

catalog = {
    "countries": ar_countries,
    "regions": {k: regions[k] for k in sorted({row[2] for row in cities.values()} - {""})},
    "cities": records,
}
output.write_bytes(gzip.compress(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).encode(), compresslevel=8, mtime=0))
print(f"{len(cities):,} places in {len({row[1] for row in cities.values()})} countries and territories")
