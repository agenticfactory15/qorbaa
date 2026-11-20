import { BadRequestException } from '@nestjs/common';
import { normalizeName } from '@qurba/arabic';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

type Row = [id: number, country: string, region: string, name: string, label: string, keys: string[]];
interface Snapshot { countries: Record<string, string>; regions: Record<string, string>; cities: Row[] }

export interface CitySelection { id: number; country: string; name: string; region: string | null }

const byArabicName = new Intl.Collator('ar');
const placeKey = (s: string) => normalizeName(s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase())
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function loadCatalog() {
  const data = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../../location-catalog/locations.json.gz'))).toString('utf8')) as Snapshot;
  const countries = Object.entries(data.countries).map(([code, name]) => ({ code, name }));
  countries.sort((a, b) => Number(b.code === 'SA') - Number(a.code === 'SA') || byArabicName.compare(a.name, b.name));
  const byId = new Map<number, Row>();
  const byCountry = new Map<string, Row[]>();
  const byLabel = new Map<string, Row>();
  for (const row of data.cities) {
    const [id, country, , , label] = row;
    const group = byCountry.get(country);
    if (group) group.push(row);
    else byCountry.set(country, [row]);
    byId.set(id, row);
    if (/[،,(]/.test(label)) byLabel.set(label, row);
  }
  const regionKeys = new Map(Object.entries(data.regions).map(([region, label]) => [region, placeKey(label)]));
  return { countries, byId, byCountry, byLabel, regions: data.regions, regionKeys };
}

let catalog: ReturnType<typeof loadCatalog> | undefined;
const data = () => catalog ??= loadCatalog();

function selection([id, country, region, name]: Row): CitySelection {
  return { id, country, name, region: data().regions[region] ?? null };
}

export const listCountries = () => data().countries;

export function searchCities(country: unknown, input: unknown): CitySelection[] {
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)) return [];
  const { byCountry, regionKeys } = data();
  const list = byCountry.get(country) ?? [];
  const query = typeof input === 'string' ? placeKey(input.slice(0, 100)) : '';
  if (!query) return list.slice(0, 6).map(selection);
  const exact: Row[] = [], starts: Row[] = [], contains: Row[] = [];
  for (const row of list) {
    const keys = row[5];
    const region = regionKeys.get(row[2]);
    if (keys.includes(query) || (region && keys.some(key => `${key} ${region}` === query))) exact.push(row);
    else if (starts.length < 12 && keys.some(key => key.startsWith(query) ||
      (region && query.startsWith(`${key} `) && region.startsWith(query.slice(key.length + 1))))) starts.push(row);
    else if (contains.length < 12 && keys.some(key => key.includes(query))) contains.push(row);
    if (exact.length === 12) break;
  }
  return [...exact, ...starts, ...contains].slice(0, 12).map(selection);
}

// Older records had no country. Map official labels and unambiguous aliases, and leave
// ambiguous legacy spellings intact where there is no safe match.
let legacyAliases: Map<string, number | null> | undefined;
const wellKnownSaudiAliases: Readonly<Record<string, number>> = {
  riyadh: 108410, 'الرياض': 108410, 'رياض': 108410,
  jeddah: 105343, 'جده': 105343,
  makkah: 104515, mecca: 104515, 'مكه': 104515,
  madinah: 109223, medina: 109223, 'المدينه': 109223,
  dammam: 110336, 'الدمام': 110336, 'دمام': 110336,
};
function findLegacy(value: string) {
  const key = placeKey(value);
  if (!key) return undefined;
  const d = data();
  const preferred = Object.hasOwn(wellKnownSaudiAliases, key) ? wellKnownSaudiAliases[key] : undefined;
  if (preferred) return d.byId.get(preferred);
  const labelMatch = d.byLabel.get(value.trim());
  if (labelMatch) return labelMatch;
  if (!legacyAliases) {
    legacyAliases = new Map();
    for (const row of d.byId.values()) for (const alias of row[5]) {
      const current = legacyAliases.get(alias);
      if (current === undefined) legacyAliases.set(alias, row[0]);
      else if (current !== row[0]) legacyAliases.set(alias, null);
    }
  }
  const id = legacyAliases.get(key);
  return id ? d.byId.get(id) : undefined;
}

export function storedCity(value: string | null, id: number | null): CitySelection | null {
  if (!value) return null;
  const d = data();
  const byId = id ? d.byId.get(id) : undefined;
  const row = byId?.[4] === value ? byId : findLegacy(value);
  return row ? selection(row) : null;
}

export function cityLabel(value: string | null, id: number | null = null): string | null {
  const selected = storedCity(value, id);
  return selected ? data().byId.get(selected.id)![4] : value?.trim() || null;
}

/** New clients send IDs. Older clients may save an exact catalog spelling or known alias. */
export function requireCity(id: unknown, legacy: unknown): { id: number; label: string } {
  const row = id === undefined
    ? (typeof legacy === 'string' && legacy.length <= 200 ? findLegacy(legacy) : undefined)
    : (typeof id === 'number' && Number.isSafeInteger(id) ? data().byId.get(id) : undefined);
  if (!row) throw new BadRequestException({ error: 'city_invalid' });
  return { id: row[0], label: row[4] };
}
