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
}

export interface NewMission {
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  points: number;
  category: string;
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
];

export function categoryEmoji(category: string | null): string {
  return CATEGORIES.find((c) => c.value === category)?.emoji ?? '📍';
}
