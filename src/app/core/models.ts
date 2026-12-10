export interface Mission {
  id: string;
  title: string;
  description: string | null;
  latitude: number;
  longitude: number;
  points: number;
  category: string | null;
  created_by: string | null;
  created_at: string;
  city: string | null;
  country: string | null;
  photo_url: string | null;
  source: string | null;
  external_id: string | null;
  popularity: number | null;
  wiki_url: string | null;
}

export interface NewMission {
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  points: number;
  category: string;
  city?: string | null;
  country?: string | null;
  photo_url?: string | null;
  source?: string;
  external_id?: string;
  popularity?: number;
  wiki_url?: string | null;
}

export interface MissionCompletion {
  id: string;
  mission_id: string;
  participant_id: string;
  completed_at: string;
}

export interface LeaderboardEntry {
  participant_id: string;
  display_name: string;
  total_points: number;
  missions_completed: number;
}

export const CATEGORIES: { value: string; label: string; emoji: string }[] = [
  { value: 'lugar', label: 'Lugar', emoji: '📍' },
  { value: 'parque', label: 'Parque', emoji: '🌳' },
  { value: 'monumento', label: 'Monumento', emoji: '🗿' },
  { value: 'histórico', label: 'Histórico', emoji: '🏛️' },
  { value: 'ruta', label: 'Ruta turística', emoji: '🧭' },
  { value: 'recomendado', label: 'Recomendado', emoji: '⭐' },
  { value: 'playa', label: 'Playa', emoji: '🏖️' },
  { value: 'museo', label: 'Museo / cultura', emoji: '🖼️' },
  { value: 'iglesia', label: 'Iglesia', emoji: '⛪' },
  { value: 'mirador', label: 'Mirador / naturaleza', emoji: '🌄' },
  { value: 'deporte', label: 'Deporte', emoji: '🏟️' },
  { value: 'compras', label: 'Compras / mercado', emoji: '🛍️' },
];

export function categoryEmoji(category: string | null): string {
  return CATEGORIES.find((c) => c.value === category)?.emoji ?? '📍';
}
