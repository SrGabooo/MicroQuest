/** Niveles de experiencia por ciudad ("Conocer <ciudad>") según lugares visitados. */
export const LEVELS = [
  { min: 0, title: 'Recién llegado', badge: '🎒' },
  { min: 1, title: 'Turista curioso', badge: '📸' },
  { min: 3, title: 'Explorador', badge: '🧭' },
  { min: 6, title: 'Conocedor', badge: '🗺️' },
  { min: 10, title: 'Guía local', badge: '🏅' },
  { min: 15, title: 'Leyenda', badge: '👑' },
];

export interface LevelInfo {
  level: number;
  title: string;
  badge: string;
  visited: number;
  /** Lugares necesarios para el siguiente nivel (null si ya es el máximo). */
  nextAt: number | null;
  /** Progreso 0..1 dentro del nivel actual. */
  progress: number;
}

export function levelFor(visited: number): LevelInfo {
  let i = 0;
  while (i + 1 < LEVELS.length && visited >= LEVELS[i + 1].min) i++;
  const current = LEVELS[i];
  const next = LEVELS[i + 1];
  const progress = next ? (visited - current.min) / (next.min - current.min) : 1;
  return { level: i + 1, title: current.title, badge: current.badge, visited, nextAt: next?.min ?? null, progress };
}
