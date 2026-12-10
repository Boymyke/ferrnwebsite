/**
 * Lead sources besides Google Maps (10 Dec 2026, Michael: "Google Maps is slow, add AI").
 *
 * - Serper (serper.dev): Google's local results through a cheap API (about $1 per 1,000 searches). Michael pastes
 *   the key in Studio; it is kept in KV and never sent back to the browser.
 * - OpenStreetMap (Overpass API): free. Businesses that mappers tagged with an office type and a website. Coverage
 *   is thinner, but each city × niche is a one-off pool that costs nothing.
 *
 * Both return the same Prospect shape as Google Maps, so the autopilot scores, enriches and files them the same way.
 */
import type { Bindings } from './env';
import { countryOf, listingToProspect, type Prospect } from './maps';

/* ── Serper ── */
export const SERPER_KEY = 'secret:serper';
export const serperKey = async (env: Bindings) => ((await env.CACHE.get(SERPER_KEY)) ?? '').trim();

const GL: Record<string, string> = { USA: 'us', UK: 'gb', Canada: 'ca', Ireland: 'ie', UAE: 'ae', Nigeria: 'ng' };

export async function searchSerper(env: Bindings, query: string, city: string): Promise<Prospect[]> {
  const key = await serperKey(env);
  if (!key) throw new Error('No Serper key yet');
  const gl = GL[countryOf(city) ?? ''] ?? 'us';
  const res = await fetch('https://google.serper.dev/places', {
    method: 'POST', headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
    body: JSON.stringify({ q: query, gl, num: 20 }), signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Serper error ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as any;
  const month = new Date().toISOString().slice(0, 7);
  const used = Number((await env.CACHE.get(`serper:calls:${month}`)) ?? 0);
  await env.CACHE.put(`serper:calls:${month}`, String(used + 1), { expirationTtl: 60 * 60 * 24 * 62 });
  return (data.places ?? []).map((p: any) => listingToProspect({
    id: `serper:${p.cid ?? p.placeId ?? p.title}`, name: String(p.title ?? ''), address: p.address, phone: p.phoneNumber,
    website: p.website, rating: p.rating, reviews: p.ratingCount ?? 0,
    maps_url: p.cid ? `https://maps.google.com/?cid=${p.cid}` : undefined, status: 'OPERATIONAL',
  })).filter((p: Prospect) => p.name);
}

/** Checks a pasted key with one search, so Studio can say straight away whether it works. */
export async function testSerperKey(key: string): Promise<string | null> {
  try {
    const r = await fetch('https://google.serper.dev/places', { method: 'POST', headers: { 'X-API-KEY': key, 'content-type': 'application/json' }, body: JSON.stringify({ q: 'home care agency Baltimore', gl: 'us' }), signal: AbortSignal.timeout(15000) });
    if (r.ok) return null;
    return r.status === 401 || r.status === 403 ? 'Serper did not accept this key.' : `Serper answered ${r.status}.`;
  } catch (e: any) { return `Could not reach Serper: ${e?.message ?? e}`; }
}

/* ── OpenStreetMap ── */
/** City centres (lat, lon). The search box is about ±0.3° around it: the city and its nearer suburbs. */
export const CITY_CENTER: Record<string, [number, number]> = {
  lagos: [6.52, 3.38], abuja: [9.06, 7.49], 'port harcourt': [4.82, 7.03],
  london: [51.51, -0.13], manchester: [53.48, -2.24], birmingham: [52.49, -1.89], leeds: [53.80, -1.55], leicester: [52.64, -1.13],
  nottingham: [52.95, -1.15], sheffield: [53.38, -1.47], liverpool: [53.41, -2.98], glasgow: [55.86, -4.25], luton: [51.88, -0.42], reading: [51.45, -0.97],
  houston: [29.76, -95.37], dallas: [32.78, -96.80], atlanta: [33.75, -84.39], 'new york': [40.71, -74.01], 'washington dc': [38.91, -77.04],
  baltimore: [39.29, -76.61], chicago: [41.88, -87.63], philadelphia: [39.95, -75.17], boston: [42.36, -71.06], minneapolis: [44.98, -93.27],
  charlotte: [35.23, -80.84], columbus: [39.96, -83.00], raleigh: [35.78, -78.64],
  toronto: [43.65, -79.38], calgary: [51.05, -114.07], edmonton: [53.55, -113.49], ottawa: [45.42, -75.70], winnipeg: [49.90, -97.14], montreal: [45.50, -73.57],
  dublin: [53.35, -6.26], cork: [51.90, -8.47], dubai: [25.20, 55.27],
};

/** OpenStreetMap tags for each niche (only niches where mappers tag businesses reliably). */
const OSM_TAGS: Record<string, string[]> = {
  logistics: ['office~"logistics|courier|moving_company|freight_forwarder|transport"', 'shop="courier"'],
  homecare: ['healthcare~"home_care|caregiver|nursing"', 'social_facility~"nursing_home|assisted_living|group_home"', 'office="healthcare"'],
  staffing: ['office~"employment_agency|recruitment"'],
  realestate: ['office~"property_developer|construction_company|real_estate_developer"'],
  construction: ['office~"construction_company|architect"'],
  clinic: ['amenity~"clinic|doctors"'],
  professional: ['office~"lawyer|accountant|consulting"'],
};
export const osmNiche = (niche: string) => !!OSM_TAGS[niche];

export async function searchOsm(niche: string, city: string): Promise<Prospect[]> {
  const c = CITY_CENTER[city.trim().toLowerCase()];
  const tags = OSM_TAGS[niche];
  if (!c || !tags) return [];
  const d = 0.3, bbox = `${c[0] - d},${c[1] - d},${c[0] + d},${c[1] + d}`;
  const q = `[out:json][timeout:20];(${tags.map((t) => `nwr[${t}]["website"](${bbox});nwr[${t}]["contact:website"](${bbox});`).join('')});out center tags 120;`;
  // The public Overpass servers are often busy: try the main one, then two mirrors.
  let data: any = null, last = '';
  for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
    try {
      const res = await fetch(host, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'FerrnLeadCheck/1.0 (+https://www.ferrnagency.com)' },
        body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(25000),
      });
      if (res.ok) { data = await res.json(); break; }
      last = `OpenStreetMap error ${res.status}`;
    } catch (e: any) { last = `OpenStreetMap: ${e?.message ?? e}`; }
  }
  if (!data) throw new Error(last || 'OpenStreetMap did not answer');
  const seen = new Set<string>();
  const out: Prospect[] = [];
  for (const el of data.elements ?? []) {
    const t = el.tags ?? {};
    const name = String(t.name ?? '').trim();
    let website = String(t.website ?? t['contact:website'] ?? '').trim();
    if (!name || !website) continue;
    if (!/^https?:\/\//i.test(website)) website = 'https://' + website;
    const k = name.toLowerCase();
    if (seen.has(k)) continue; seen.add(k);
    const address = [t['addr:housenumber'], t['addr:street'], t['addr:city'] ?? city, t['addr:postcode']].filter(Boolean).join(' ');
    out.push(listingToProspect({ id: `osm:${el.type}/${el.id}`, name, address, phone: t.phone ?? t['contact:phone'], website, status: 'OPERATIONAL' }));
  }
  return out;
}
