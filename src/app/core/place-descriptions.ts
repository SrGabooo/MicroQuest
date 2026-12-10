/**
 * Descripciones cortas (1 frase, ~140 caracteres) para los lugares:
 *  1) primera frase del artículo de Wikipedia en español, si existe;
 *  2) la descripción de Wikidata si es informativa;
 *  3) un texto según el tipo de lugar.
 */

export interface DescribablePlace {
  title: string;
  category: string | null;
  description?: string | null;
  wiki_url?: string | null;
}

const MAX = 140;

const TEMPLATES: Record<string, (city: string) => string> = {
  playa: (c) => `Zona costera de ${c} para caminar junto al mar y ver el atardecer.`,
  mirador: (c) => `Rincón natural de ${c} con buenas vistas panorámicas.`,
  parque: (c) => `Área verde de ${c} para pasear, descansar y respirar aire libre.`,
  museo: (c) => `Espacio cultural de ${c} con exposiciones y actividades.`,
  iglesia: (c) => `Templo y punto de referencia histórico de ${c}.`,
  monumento: (c) => `Monumento emblemático de ${c}, ideal para una foto.`,
  'histórico': (c) => `Lugar con historia que forma parte de la identidad de ${c}.`,
  deporte: (c) => `Escenario deportivo de ${c} donde se vive la pasión local.`,
  compras: (c) => `Centro de compras y encuentro de ${c}.`,
  restaurante: (c) => `Restaurante recomendado por exploradores de ${c}.`,
  cafeteria: (c) => `Cafetería recomendada para una pausa en ${c}.`,
  bar: (c) => `Bar recomendado para compartir en ${c}.`,
  cancha: (c) => `Cancha deportiva para jugar un partido en ${c}.`,
  tienda: (c) => `Tienda recomendada por exploradores de ${c}.`,
  farmacia: (c) => `Farmacia útil para tener a mano en ${c}.`,
  hotel: (c) => `Alojamiento recomendado en ${c}.`,
  gimnasio: (c) => `Gimnasio para entrenar en ${c}.`,
  mercado: (c) => `Mercado con productos y sabores locales de ${c}.`,
  hospital: (c) => `Centro de salud de ${c}.`,
};

const COAST_POINTS: ((c: string) => string)[] = [
  (c) => `Punta costera de ${c} con vista abierta al océano.`,
  (c) => `Mirador natural sobre el mar en la costa de ${c}.`,
  (c) => `Saliente rocoso de la costa de ${c}, ideal al atardecer.`,
  (c) => `Rincón costero de ${c} para ver olas y aves marinas.`,
  (c) => `Extremo de la costa de ${c}, perfecto para una caminata junto al mar.`,
];

/** Elige una variante estable según el nombre, evitando textos ya usados en la misma ciudad. */
function pick(list: ((c: string) => string)[], key: string, city: string, used?: Set<string>): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  for (let i = 0; i < list.length; i++) {
    const text = list[(h + i) % list.length](city);
    if (!used?.has(text)) return text;
  }
  return list[h % list.length](city);
}

function byTitle(title: string, city: string, used?: Set<string>): string | null {
  if (/^(punta|cabo)\b/i.test(title)) return pick(COAST_POINTS, title, city, used);
  if (/^bah[ií]a\b/i.test(title)) return `Bahía de ${city}, puerta al mar y a la vida pesquera.`;
  if (/^playa\b/i.test(title)) return TEMPLATES['playa'](city);
  if (/^(puerto|muelle|malec[oó]n)\b/i.test(title)) return `Frente marítimo de ${city}, con barcos y movimiento portuario.`;
  if (/^universidad\b/i.test(title)) return `Campus universitario de ${city}.`;
  return null;
}

export function fallbackDescription(p: DescribablePlace, city: string, used?: Set<string>): string {
  return byTitle(p.title, city, used) ?? TEMPLATES[p.category ?? '']?.(city) ?? `Lugar destacado de ${city} para descubrir.`;
}

/** Limpia y recorta un texto a una frase corta. */
export function shorten(text: string): string {
  let t = text
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // caracteres invisibles
    .replace(/\s*\([^()]*\)/g, '') // paréntesis (pronunciación, fechas…)
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Es (un|una) /, ''); // "Es una playa…" → "Playa…"
  const firstSentence = /^(.+?[.!?])(\s|$)/.exec(t);
  if (firstSentence && firstSentence[1].length >= 40) t = firstSentence[1];
  if (t.length > MAX) {
    t = t.slice(0, MAX);
    t = t.slice(0, t.lastIndexOf(' ')).replace(/[,;:]$/, '') + '…';
  }
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function isGeneric(d: string | null | undefined, city: string): boolean {
  if (!d) return true;
  const s = d.trim();
  return s.length < 25 || /^lugar destacado/i.test(s) || s.toLowerCase() === city.toLowerCase();
}

/** Primeras frases de Wikipedia (es) para varios artículos a la vez. */
async function wikipediaIntros(places: DescribablePlace[]): Promise<Map<DescribablePlace, string>> {
  const out = new Map<DescribablePlace, string>();
  const byPageId = new Map<string, DescribablePlace>();
  const byTitle = new Map<string, DescribablePlace>();
  for (const p of places) {
    const url = p.wiki_url ?? '';
    if (!url.startsWith('https://es.wikipedia.org/')) continue;
    const curid = /[?&]curid=(\d+)/.exec(url)?.[1];
    if (curid) byPageId.set(curid, p);
    else {
      const title = decodeURIComponent(url.split('/wiki/')[1] ?? '').replace(/_/g, ' ');
      if (title) byTitle.set(title, p);
    }
  }
  const base =
    'https://es.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1' +
    '&prop=extracts&exintro=1&explaintext=1&exsentences=2&exlimit=20';
  const batches: string[] = [];
  const ids = [...byPageId.keys()];
  for (let i = 0; i < ids.length; i += 20) batches.push(`${base}&pageids=${ids.slice(i, i + 20).join('|')}`);
  const titles = [...byTitle.keys()];
  for (let i = 0; i < titles.length; i += 20)
    batches.push(`${base}&titles=${titles.slice(i, i + 20).map(encodeURIComponent).join('|')}`);

  await Promise.all(
    batches.map(async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        const data = await res.json();
        const redirects = new Map<string, string>(
          [...(data?.query?.redirects ?? []), ...(data?.query?.normalized ?? [])].map((r: any) => [r.to, r.from]),
        );
        for (const page of Object.values<any>(data?.query?.pages ?? {})) {
          if (!page.extract) continue;
          let p = byPageId.get(String(page.pageid));
          if (!p) {
            let t: string | undefined = page.title;
            while (t && !byTitle.has(t) && redirects.has(t)) t = redirects.get(t);
            p = t ? byTitle.get(t) : undefined;
          }
          if (p) out.set(p, shorten(page.extract));
        }
      } catch {
        /* sin Wikipedia: se usan las alternativas */
      }
    }),
  );
  return out;
}

/** Devuelve una descripción corta para cada lugar, en el mismo orden. */
export async function shortDescriptions(places: DescribablePlace[], city: string): Promise<string[]> {
  const intros = await wikipediaIntros(places);
  const used = new Set<string>();
  return places.map((p) => {
    const intro = intros.get(p);
    let text: string;
    if (intro && intro.length >= 30) text = intro;
    else if (!isGeneric(p.description, city)) text = shorten(p.description!);
    else text = fallbackDescription(p, city, used);
    used.add(text);
    return text;
  });
}
