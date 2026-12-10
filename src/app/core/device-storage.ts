/** Acceso seguro a localStorage: el usuario y sus visitas quedan guardados en este dispositivo. */
export const KEYS = {
  participantId: 'microquest.participantId',
  displayName: 'microquest.displayName',
  locationEnabled: 'microquest.locationEnabled',
  visits: 'microquest.visits',
} as const;

export function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeItem(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* almacenamiento no disponible (modo privado, etc.) */
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = readItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Identificador del jugador en este dispositivo (se crea una sola vez). */
export function deviceParticipantId(): string {
  let id = readItem(KEYS.participantId);
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    id = crypto.randomUUID();
    writeItem(KEYS.participantId, id);
  }
  return id;
}
