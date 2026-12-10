import { distanceMeters } from './geo';
import { NewMission } from './models';
import { shortDescriptions } from './place-descriptions';

/**
 * Descubre los lugares destacados de una ciudad con datos abiertos:
 *  - Wikidata (lugares con coordenadas, tipo, popularidad = nº de artículos en Wikipedia y foto P18)
 *  - Wikipedia (artículos geolocalizados en español e inglés, con miniatura)
 *  - Wikimedia Commons (foto cercana o por nombre cuando el lugar no trae una)
 */

export interface CityRef {
  name: string;
  country: string;
  lat: number;
  lng: number;
}

interface Candidate {
  key: string;
  title: string;
  description: string;
  lat: number;
  lng: number;
  photo: string | null;
  popularity: number;
  wikiUrl: string | null;
  kind: string;
}

const RADIUS_KM = 10;
const MAX_PLACES = 15;

/** Palabras que indican un lugar visitable, con la categoría que le corresponde. */
const KIND_RULES: [RegExp, string][] = [
  [/\b(playa|beach|bahía|bahia|bay|cabo|punta|isla|island|costa)\b/i, 'playa'],
  [/\b(museo|museum|galería|galeria|gallery|teatro|theatre|theater|biblioteca|library|centro cultural|casa de la cultura)\b/i, 'museo'],
  [/\b(iglesia|church|catedral|cathedral|basílica|basilica|templo|temple|santuario|sanctuary|capilla|chapel|convento|monasterio|mezquita|mosque)\b/i, 'iglesia'],
  [/\b(mirador|viewpoint|cerro|montaña|mountain|volcán|volcan|cascada|waterfall|lago|lake|laguna|lagoon|reserva|reserve|bosque|forest|río|river|manglar)\b/i, 'mirador'],
  [/\b(parque|park|jardín|jardin|garden|zoológico|zoologico|zoo|acuario|aquarium)\b/i, 'parque'],
  [/\b(monumento|monument|estatua|statue|escultura|sculpture|memorial|obelisco|faro|lighthouse|torre|tower|puente|bridge)\b/i, 'monumento'],
  [/\b(plaza|square|palacio|palace|castillo|castle|fortaleza|fortress|fuerte|ruinas|ruins|arqueológico|arqueologico|archaeological|histórico|historico|edificio|building|malecón|malecon|puerto|port|muelle|pier|centro histórico|barrio histórico)\b/i, 'histórico'],
  [/\b(estadio|stadium|arena|coliseo|hipódromo)\b/i, 'deporte'],
  [/\b(mercado|market|centro comercial|mall|shopping)\b/i, 'compras'],
  [/\b(universidad|university)\b/i, 'lugar'],
  [/\b(atracción turística|tourist attraction|sitio turístico)\b/i, 'lugar'],
];

/** Cosas con coordenadas que no son lugares para visitar. */
const BLOCK = /\b(periodo|period|república|republic|imperio|empire|dinastía|explosión|explosion|tragedia|tragedy|desastre|disaster|masacre|massacre|matanza|killing|asesinato|incendio|fire of|evento|event|siege|asedio|hotel|hostal|hostel|motel|accidente|accident|vuelo|flight|terremoto|earthquake|batalla|battle|naufragio|shipwreck|cantón|canton|provincia|province|parroquia|parish|municipio|municipality|distrito|district|arroyo|stream|escuela|school|unidad educativa|colegio|aeropuerto|airport|estación meteorológica|empresa|company|hospital|clínica|asentamiento|localidad|ciudad de|city in|town in|barrio de|neighbourhood)\b/i;

function classify(text: string): string | null {
  if (BLOCK.test(text)) return null;
  for (const [re, kind] of KIND_RULES) if (re.test(text)) return kind;
  return null;
}

const STOPWORDS = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'y', 'the', 'of', 'and']);

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w))
    .join(' ');
}

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

async function fromWikidata(city: CityRef): Promise<Candidate[]> {
  const query = `
SELECT ?item ?itemLabel ?itemDescription ?coord ?img ?sitelinks ?article
  (GROUP_CONCAT(DISTINCT ?typeLabel; separator=", ") AS ?types) WHERE {
  SERVICE wikibase:around {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:center "Point(${city.lng} ${city.lat})"^^geo:wktLiteral .
    bd:serviceParam wikibase:radius "${RADIUS_KM}" .
  }
  OPTIONAL { ?item wdt:P18 ?img . }
  ?item wikibase:sitelinks ?sitelinks .
  FILTER(?sitelinks > 0)
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://es.wikipedia.org/> . }
  OPTIONAL { ?item wdt:P31 ?type . ?type rdfs:label ?typeLabel . FILTER(LANG(?typeLabel) = "es") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en". }
}
GROUP BY ?item ?itemLabel ?itemDescription ?coord ?img ?sitelinks ?article
ORDER BY DESC(?sitelinks)
LIMIT 300`;
  const data = await getJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query), {
    headers: { Accept: 'application/sparql-results+json' },
  });
  const out: Candidate[] = [];
  for (const b of data.results.bindings) {
    const title: string = b.itemLabel?.value ?? '';
    if (!title || /^Q\d+$/.test(title)) continue;
    const description: string = b.itemDescription?.value ?? '';
    const kind = classify(`${b.types?.value ?? ''} ${description} ${title}`);
    if (!kind) continue;
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
    if (!m) continue;
    const photo = b.img?.value ? b.img.value.replace(/^http:/, 'https:') + '?width=640' : null;
    out.push({
      key: 'wd:' + b.item.value.split('/').pop(),
      title,
      description,
      lat: +m[2],
      lng: +m[1],
      photo,
      popularity: Number(b.sitelinks?.value ?? 0) + (b.article ? 3 : 0) + (photo ? 2 : 0) - (kind === 'lugar' ? 3 : 0),
      wikiUrl: b.article?.value ?? null,
      kind,
    });
  }
  return out;
}

async function fromWikipedia(city: CityRef, lang: 'es' | 'en'): Promise<Candidate[]> {
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
    `&generator=geosearch&ggscoord=${city.lat}%7C${city.lng}&ggsradius=10000&ggslimit=50` +
    `&prop=pageimages%7Ccoordinates%7Cdescription&piprop=thumbnail&pithumbsize=640&pilimit=50&colimit=50`;
  const data = await getJson(url);
  const pages = Object.values<any>(data?.query?.pages ?? {});
  const out: Candidate[] = [];
  for (const p of pages) {
    const c = p.coordinates?.[0];
    if (!c) continue;
    const description: string = p.description ?? '';
    const kind = classify(`${description} ${p.title}`);
    if (!kind) continue;
    out.push({
      key: `wp:${lang}:${p.pageid}`,
      title: p.title.replace(/\s*\(.*?\)\s*$/, ''),
      description,
      lat: c.lat,
      lng: c.lon,
      photo: p.thumbnail?.source ?? null,
      popularity: (lang === 'es' ? 4 : 2) + (p.thumbnail ? 2 : 0),
      wikiUrl: `https://${lang}.wikipedia.org/?curid=${p.pageid}`,
      kind,
    });
  }
  return out;
}

/** Une candidatos repetidos (mismo nombre o muy cercanos con nombre parecido). */
function merge(all: Candidate[], city: CityRef): Candidate[] {
  const cityName = normalize(city.name);
  const result: Candidate[] = [];
  for (const c of all.sort((a, b) => b.popularity - a.popularity)) {
    const n = normalize(c.title);
    if (!n || n === cityName) continue;
    const dup = result.find((r) => {
      const rn = normalize(r.title);
      const close = distanceMeters(r.lat, r.lng, c.lat, c.lng) < 400;
      return rn === n || (close && (rn.includes(n) || n.includes(rn)));
    });
    if (dup) {
      dup.photo ??= c.photo;
      dup.wikiUrl ??= c.wikiUrl;
      if (!dup.description && c.description) dup.description = c.description;
      dup.popularity += Math.min(c.popularity, 5);
    } else {
      result.push({ ...c });
    }
  }
  return result;
}

/** Busca una foto en Wikimedia Commons: primero por nombre, luego por cercanía. */
async function commonsPhoto(c: Candidate, city: CityRef): Promise<string | null> {
  const base = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo&iiprop=url%7Cmime&iiurlwidth=640';
  const pick = (data: any): string | null => {
    const pages = Object.values<any>(data?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      // Solo fotografías (JPEG), sin mapas, logos, banderas ni iconos
      if (/(map|mapa|locator|location|logo|icon|flag|bandera|escudo|coat of arms|seal|diagram|plano)/i.test(p.title)) continue;
      if (info?.thumburl && /image\/jpeg/.test(info.mime ?? '')) return info.thumburl;
    }
    return null;
  };
  try {
    const search = `${c.title} ${city.name} filetype:bitmap`;
    const bySearch = await getJson(
      `${base}&generator=search&gsrnamespace=6&gsrlimit=3&gsrsearch=${encodeURIComponent(search)}`,
    );
    const found = pick(bySearch);
    if (found) return found;
    const near = await getJson(
      `${base}&generator=geosearch&ggsnamespace=6&ggsradius=600&ggslimit=5&ggscoord=${c.lat}%7C${c.lng}`,
    );
    return pick(near);
  } catch {
    return null;
  }
}

export async function discoverPlaces(city: CityRef): Promise<NewMission[]> {
  const [wd, es] = await Promise.allSettled([fromWikidata(city), fromWikipedia(city, 'es')]);
  let all = [wd, es].flatMap((s) => (s.status === 'fulfilled' ? s.value : []));
  // Inglés solo como respaldo si hay pocos lugares en español
  if (all.length < 8) {
    const en = await fromWikipedia(city, 'en').catch(() => []);
    all = all.concat(en);
  }
  const top = merge(all, city).slice(0, MAX_PLACES);

  await Promise.all(
    top.map(async (c) => {
      if (!c.photo) c.photo = await commonsPhoto(c, city);
    }),
  );

  const descriptions = await shortDescriptions(
    top.map((c) => ({ title: c.title, category: c.kind, description: c.description, wiki_url: c.wikiUrl })),
    city.name,
  );

  return top.map((c, i) => ({
    title: (c.title.charAt(0).toUpperCase() + c.title.slice(1)).slice(0, 80),
    description: descriptions[i],
    latitude: c.lat,
    longitude: c.lng,
    points: Math.min(30, 10 + Math.round(c.popularity / 5) * 5),
    category: c.kind,
    city: city.name,
    country: city.country,
    photo_url: c.photo && c.photo.startsWith('https://') ? c.photo : null,
    source: 'discovery',
    external_id: c.key,
    popularity: c.popularity,
    wiki_url: c.wikiUrl,
  }));
}
