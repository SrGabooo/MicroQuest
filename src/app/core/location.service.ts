import { Injectable, signal } from '@angular/core';

export interface UserPosition {
  lat: number;
  lng: number;
}

/** Ubicación del usuario vía la API de geolocalización del navegador. */
@Injectable({ providedIn: 'root' })
export class LocationService {
  readonly position = signal<UserPosition | null>(null);
  readonly status = signal<'idle' | 'locating' | 'ok' | 'denied'>('idle');

  locate(): Promise<UserPosition | null> {
    if (!('geolocation' in navigator)) {
      this.status.set('denied');
      return Promise.resolve(null);
    }
    this.status.set('locating');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          this.position.set(p);
          this.status.set('ok');
          resolve(p);
        },
        () => {
          this.status.set('denied');
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000 },
      );
    });
  }
}
