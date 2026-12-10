import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { QuestStore } from './quest-store.service';
import { CityRef, discoverPlaces } from './place-discovery';
import { distanceMeters } from './geo';

export interface CitySearchResult extends CityRef {
  /** Texto para mostrar: "Quito, Pichincha, Ecuador". */
  label: string;
}

/**
 * Ciudad del jugador (detectada por GPS) y ciudad que está viendo.
 * Por defecto se ve la ciudad detectada; el jugador puede cambiar a otra para ver sus lugares.
 */
@Injectable({ providedIn: 'root' })
export class CityService {
  private readonly supabase = inject(SupabaseService);
  private readonly store = inject(QuestStore);

  /** Ciudad donde está el jugador según su GPS. */
  readonly detected = signal<CityRef | null>(null);
  /** Ciudad elegida manualmente para explorar (null = la detectada). */
  readonly viewing = signal<CityRef | null>(null);
  /** Ciudad que se muestra en Explorar. */
  readonly city = computed(() => this.viewing() ?? this.detected());
  /** true si se está viendo una ciudad distinta a la del jugador. */
  readonly browsing = computed(() => {
    const v = this.viewing();
    const d = this.detected();
    return !!v && !(d && d.name === v.name && d.country === v.country);
  });
  readonly status = signal<'idle' | 'detecting' | 'discovering' | 'ready' | 'error'>('idle');
  /** Ciudades que ya tienen lugares guardados en Supabase. */
  readonly knownCities = signal<(CityRef & { places: number })[]>([]);

  private lastCheck: { lat: number; lng: number } | null = null;
  private busy = false;

  /** Llamar cada vez que cambia la posición; solo vuelve a consultar si el jugador se movió más de 10 km. */
  async update(pos: { lat: number; lng: number }): Promise<void> {
    if (this.busy) return;
    if (this.lastCheck && distanceMeters(this.lastCheck.lat, this.lastCheck.lng, pos.lat, pos.lng) < 10000) return;
    this.busy = true;
    this.lastCheck = pos;
    try {
      if (!this.browsing()) this.status.set('detecting');
      const city = await this.reverseGeocode(pos);
      this.detected.set(city);
      await this.ensurePlaces(city, !this.browsing());
      if (!this.browsing()) this.status.set('ready');
    } catch {
      if (!this.browsing()) this.status.set('error');
    } finally {
      this.busy = false;
    }
  }

  /** Cambia a otra ciudad y se asegura de que tenga lugares. */
  async browse(target: CityRef): Promise<void> {
    this.status.set('detecting');
    // Se normaliza el nombre igual que con el GPS para no duplicar ciudades
    const city = await this.reverseGeocode({ lat: target.lat, lng: target.lng }, target);
    this.viewing.set(city);
    try {
      await this.ensurePlaces(city, true);
      this.status.set('ready');
    } catch {
      this.status.set('error');
    }
  }

  /** Vuelve a la ciudad detectada por GPS. */
  backToMine(): void {
    this.viewing.set(null);
    this.status.set(this.detected() ? 'ready' : 'idle');
  }

  /** Ciudades con lugares guardados, con su número de lugares públicos. */
  async loadKnownCities(): Promise<void> {
    const db = this.supabase.client;
    const { data } = await db.from('cities').select('name, country, latitude, longitude').order('name');
    if (!data) return;
    const missions = this.store.missions();
    this.knownCities.set(
      data
        .filter((c) => c.name !== 'tu zona')
        .map((c) => ({
        name: c.name,
        country: c.country,
        lat: c.latitude,
        lng: c.longitude,
        places: missions.filter((m) => m.city === c.name && (m.country ?? '') === c.country).length,
      }))
        .filter((c) => c.places > 0),
    );
  }

  /** Busca ciudades por nombre (Nominatim / OpenStreetMap). */
  async search(query: string): Promise<CitySearchResult[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&accept-language=es` +
      `&featureType=settlement&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const data: any[] = await res.json();
    const seen = new Set<string>();
    const out: CitySearchResult[] = [];
    for (const r of data) {
      const a = r.address ?? {};
      const name = a.city ?? a.town ?? a.village ?? a.municipality ?? r.name;
      if (!name) continue;
      const key = `${name}|${a.country ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        name,
        country: a.country ?? '',
        lat: +r.lat,
        lng: +r.lon,
        label: [name, a.state, a.country].filter(Boolean).join(', '),
      });
    }
    return out;
  }

  private async reverseGeocode(pos: { lat: number; lng: number }, fallback?: CityRef): Promise<CityRef> {
    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=es` +
      `&lat=${pos.lat}&lon=${pos.lng}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const d = await res.json();
      const a = d.address ?? {};
      const name = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? a.state ?? fallback?.name ?? 'tu zona';
      return {
        name,
        country: a.country ?? fallback?.country ?? '',
        lat: d.lat ? +d.lat : pos.lat,
        lng: d.lon ? +d.lon : pos.lng,
      };
    } catch {
      return fallback ?? { name: 'tu zona', country: '', lat: pos.lat, lng: pos.lng };
    }
  }

  /** Si es la primera vez que alguien juega o mira esta ciudad, descubre y guarda sus lugares. */
  private async ensurePlaces(city: CityRef, showStatus: boolean): Promise<void> {
    const db = this.supabase.client;
    const { data: existing } = await db
      .from('cities')
      .select('id')
      .eq('name', city.name)
      .eq('country', city.country)
      .maybeSingle();
    if (existing) return;

    if (showStatus) this.status.set('discovering');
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
