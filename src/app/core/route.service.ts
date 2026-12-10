import { Injectable } from '@angular/core';
import { distanceMeters } from './geo';

export interface WalkingRoute {
  /** Puntos [lat, lng] de la ruta. */
  path: [number, number][];
  distance: number;
  duration: number;
  /** true si no hubo servicio de rutas y se dibuja una línea recta. */
  approximate: boolean;
}

/** Rutas a pie usando OSRM (perfil peatonal de routing.openstreetmap.de). */
@Injectable({ providedIn: 'root' })
export class RouteService {
  async walking(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<WalkingRoute> {
    const url =
      `https://routing.openstreetmap.de/routed-foot/route/v1/foot/` +
      `${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const data = await res.json();
      const r = data?.routes?.[0];
      if (data?.code === 'Ok' && r) {
        return {
          path: (r.geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng]),
          distance: r.distance,
          duration: r.duration,
          approximate: false,
        };
      }
    } catch {
      /* se usa la línea recta */
    }
    const d = distanceMeters(from.lat, from.lng, to.lat, to.lng);
    return {
      path: [
        [from.lat, from.lng],
        [to.lat, to.lng],
      ],
      distance: d,
      duration: d / 1.3,
      approximate: true,
    };
  }
}

export function formatDuration(seconds: number): string {
  const min = Math.max(1, Math.round(seconds / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
