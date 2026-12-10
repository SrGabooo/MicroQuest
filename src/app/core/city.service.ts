import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { QuestStore } from './quest-store.service';
import { CityRef, discoverPlaces } from './place-discovery';
import { distanceMeters } from './geo';

/** Detecta la ciudad del jugador y se asegura de que sus lugares estén en Supabase. */
@Injectable({ providedIn: 'root' })
export class CityService {
  private readonly supabase = inject(SupabaseService);
  private readonly store = inject(QuestStore);

  readonly city = signal<CityRef | null>(null);
  readonly status = signal<'idle' | 'detecting' | 'discovering' | 'ready' | 'error'>('idle');
  private lastCheck: { lat: number; lng: number } | null = null;
  private busy = false;

  /** Llamar cada vez que cambia la posición; solo vuelve a consultar si el jugador se movió más de 10 km. */
  async update(pos: { lat: number; lng: number }): Promise<void> {
    if (this.busy) return;
    if (this.lastCheck && distanceMeters(this.lastCheck.lat, this.lastCheck.lng, pos.lat, pos.lng) < 10000) return;
    this.busy = true;
    this.lastCheck = pos;
    try {
      this.status.set('detecting');
      const city = await this.reverseGeocode(pos);
      this.city.set(city);
      await this.ensurePlaces(city);
      this.status.set('ready');
    } catch {
      this.status.set('error');
    } finally {
      this.busy = false;
    }
  }

  private async reverseGeocode(pos: { lat: number; lng: number }): Promise<CityRef> {
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=es` +
      `&lat=${pos.lat}&lon=${pos.lng}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const d = await res.json();
      const a = d.address ?? {};
      const name = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? a.state ?? 'tu zona';
      return {
        name,
        country: a.country ?? '',
        lat: d.lat ? +d.lat : pos.lat,
        lng: d.lon ? +d.lon : pos.lng,
      };
    } catch {
      return { name: 'tu zona', country: '', lat: pos.lat, lng: pos.lng };
    }
  }

  /** Si es la primera vez que alguien juega en esta ciudad, descubre y guarda sus lugares. */
  private async ensurePlaces(city: CityRef): Promise<void> {
    const db = this.supabase.client;
    const { data: existing } = await db
      .from('cities')
      .select('id')
      .eq('name', city.name)
      .eq('country', city.country)
      .maybeSingle();
    if (existing) return;

    this.status.set('discovering');
    const places = await discoverPlaces(city);
    if (!places.length) return; // se reintentará en la próxima visita
    const { error } = await db.from('missions').upsert(places, { onConflict: 'external_id', ignoreDuplicates: true });
    if (error) throw error;
    await db
      .from('cities')
      .upsert(
        { name: city.name, country: city.country, latitude: city.lat, longitude: city.lng },
        { onConflict: 'name,country', ignoreDuplicates: true },
      );
    await this.store.refresh();
  }
}
