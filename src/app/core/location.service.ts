import { Injectable, signal } from '@angular/core';

export interface UserPosition {
  lat: number;
  lng: number;
  /** Precisión estimada del GPS en metros. */
  accuracy: number;
}

/** Radio (m) en el que se puede completar una misión. Debe coincidir con complete_mission() en Supabase. */
export const COMPLETION_RADIUS_M = 100;

/** Ubicación del usuario vía la API de geolocalización del navegador. */
@Injectable({ providedIn: 'root' })
export class LocationService {
  readonly position = signal<UserPosition | null>(null);
  readonly status = signal<'idle' | 'locating' | 'ok' | 'denied'>('idle');
  /** El jugador decidió seguir sin ubicación. */
  readonly skipped = signal(false);
  private watchId: number | null = null;

  /** true si el navegador ya concedió el permiso antes (no hará falta preguntar). */
  async alreadyGranted(): Promise<boolean> {
    try {
      const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
      return p?.state === 'granted';
    } catch {
      return false;
    }
  }

  private toPosition(pos: GeolocationPosition): UserPosition {
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
  }

  /** Pide una posición actual y, si hay permiso, sigue el movimiento del jugador. */
  locate(): Promise<UserPosition | null> {
    if (!('geolocation' in navigator)) {
      this.status.set('denied');
      return Promise.resolve(null);
    }
    this.status.set('locating');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p = this.toPosition(pos);
          this.position.set(p);
          this.status.set('ok');
          this.startWatching();
          resolve(p);
        },
        () => {
          this.status.set(this.position() ? 'ok' : 'denied');
          resolve(this.position());
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      );
    });
  }

  private startWatching(): void {
    if (this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.position.set(this.toPosition(pos));
        this.status.set('ok');
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
  }
}
