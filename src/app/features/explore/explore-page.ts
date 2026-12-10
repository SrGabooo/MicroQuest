import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import * as L from 'leaflet';
import { CATEGORIES, Mission, categoryEmoji } from '../../core/models';
import { QuestStore } from '../../core/quest-store.service';
import { ParticipantService } from '../../core/participant.service';
import { COMPLETION_RADIUS_M, LocationService, UserPosition } from '../../core/location.service';
import { ToastService } from '../../core/toast.service';
import { CityService } from '../../core/city.service';
import { RouteService, WalkingRoute, formatDuration } from '../../core/route.service';
import { distanceMeters, formatDistance } from '../../core/geo';
import { levelFor } from '../../core/levels';

/** Radio (m) para considerar que una misión pertenece a la zona del jugador. */
const AREA_RADIUS_M = 15000;

interface PlaceView {
  mission: Mission;
  visits: number;
  distance: number | null;
  done: boolean;
  near: boolean;
}

@Component({
  selector: 'mq-explore-page',
  imports: [FormsModule],
  templateUrl: './explore-page.html',
  styleUrl: './explore-page.scss',
})
export class ExplorePage implements AfterViewInit, OnDestroy {
  protected readonly store = inject(QuestStore);
  protected readonly participant = inject(ParticipantService);
  protected readonly location = inject(LocationService);
  protected readonly cityService = inject(CityService);
  private readonly routes = inject(RouteService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  private readonly mapEl = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private readonly mapBox = viewChild.required<ElementRef<HTMLElement>>('mapBox');
  private map?: L.Map;
  private markers = new Map<string, L.Marker>();
  private meMarker?: L.Marker;
  private accuracyCircle?: L.Circle;
  private routeLine?: L.Polyline;
  private routeFrom?: { lat: number; lng: number };
  private draftMarker?: L.Marker;
  private resizeObserver?: ResizeObserver;
  private centeredOnUser = false;
  private centeredOnMissions = false;
  private prevLevel: { city: string; level: number } | null = null;

  protected readonly emoji = categoryEmoji;
  protected readonly categories = CATEGORIES;
  protected readonly radius = COMPLETION_RADIUS_M;
  protected readonly city = this.cityService.city;
  protected readonly selectedId = signal<string | null>(null);
  protected readonly walk = signal<WalkingRoute | null>(null);
  protected readonly routing = signal(false);
  protected readonly busy = signal<string | null>(null);
  protected readonly createMode = signal(false);
  protected readonly draft = signal<{ lat: number; lng: number } | null>(null);
  protected readonly saving = signal(false);
  form = { title: '', description: '', points: 10, category: 'lugar' };

  /** Misiones de la ciudad actual (por nombre de ciudad o cercanía). */
  protected readonly cityMissions = computed(() => {
    const city = this.city();
    const pos = this.location.position();
    const center = pos ?? (city ? { lat: city.lat, lng: city.lng } : null);
    return this.store
      .missions()
      .filter(
        (m) =>
          (city && m.city === city.name) ||
          (center && distanceMeters(center.lat, center.lng, m.latitude, m.longitude) <= AREA_RADIUS_M),
      );
  });

  /** Lugares de la ciudad, los más visitados primero. */
  protected readonly places = computed<PlaceView[]>(() => {
    const pos = this.location.position();
    const done = this.store.myCompletedIds();
    const counts = this.store.completionCount();
    const tolerance = COMPLETION_RADIUS_M + Math.min(pos?.accuracy ?? 0, 50);
    return this.cityMissions()
      .map((m) => {
        const distance = pos ? distanceMeters(pos.lat, pos.lng, m.latitude, m.longitude) : null;
        return {
          mission: m,
          visits: counts.get(m.id) ?? 0,
          distance,
          done: done.has(m.id),
          near: distance !== null && distance <= tolerance,
        };
      })
      .sort(
        (a, b) =>
          b.visits - a.visits ||
          (b.mission.popularity ?? 0) - (a.mission.popularity ?? 0) ||
          (a.distance ?? 0) - (b.distance ?? 0),
      );
  });

  protected readonly level = computed(() => {
    const done = this.store.myCompletedIds();
    return levelFor(this.cityMissions().filter((m) => done.has(m.id)).length);
  });

  protected readonly selected = computed(() => this.places().find((p) => p.mission.id === this.selectedId()) ?? null);

  constructor() {
    // Ciudad: se detecta con la posición en tiempo real
    effect(() => {
      const pos = this.location.position();
      if (pos) untracked(() => this.cityService.update(pos));
    });
    // Marcadores
    effect(() => {
      this.places();
      untracked(() => this.renderMarkers());
    });
    // Personita del jugador + ruta en tiempo real
    effect(() => {
      const pos = this.location.position();
      untracked(() => {
        this.drawMe(pos);
        this.maybeRefreshRoute(pos);
      });
    });
    // Subida de nivel
    effect(() => {
      const lvl = this.level();
      const city = this.city()?.name;
      if (!city) return;
      untracked(() => {
        if (this.prevLevel && this.prevLevel.city === city && lvl.level > this.prevLevel.level) {
          this.toast.show(`${lvl.badge} ¡Subiste a nivel ${lvl.level} en Conocer ${city}: ${lvl.title}!`, 'ok');
        }
        this.prevLevel = { city, level: lvl.level };
      });
    });
  }

  ngAfterViewInit(): void {
    this.map = L.map(this.mapEl().nativeElement, { zoomControl: false, worldCopyJump: true }).setView([5, -70], 3);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.map);
    this.map.on('click', (e: L.LeafletMouseEvent) => {
      if (this.createMode()) this.setDraft(e.latlng.lat, e.latlng.lng);
    });
    // El recuadro cambia de tamaño al cargar la ciudad/nivel o al girar el móvil
    this.resizeObserver = new ResizeObserver(() => this.map?.invalidateSize({ pan: false }));
    this.resizeObserver.observe(this.mapEl().nativeElement);
    this.drawMe(this.location.position());
    this.renderMarkers();
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.map?.remove();
  }

  // ---------- Jugador ----------

  private meIcon(): L.DivIcon {
    const nick = (this.participant.displayName() ?? 'Tú').replace(/[<>&"]/g, '');
    return L.divIcon({
      className: '',
      html: `<div class="mq-me">
        <span class="mq-me-pulse"></span>
        <div class="mq-me-body"><svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="4.6" r="2.9"/>
          <path d="M12 8.4c-2.6 0-4.4 1.9-4.4 4.3v3.4h2.1V22h4.6v-5.9h2.1v-3.4c0-2.4-1.8-4.3-4.4-4.3z"/>
        </svg></div>
        <span class="mq-me-name">${nick}</span>
      </div>`,
      iconSize: [44, 60],
      iconAnchor: [22, 44],
    });
  }

  private drawMe(pos: UserPosition | null): void {
    if (!this.map || !pos) return;
    const ll: L.LatLngTuple = [pos.lat, pos.lng];
    if (!this.meMarker) {
      this.accuracyCircle = L.circle(ll, {
        radius: pos.accuracy,
        color: '#0ea5b7',
        weight: 1,
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(this.map);
      this.meMarker = L.marker(ll, { icon: this.meIcon(), zIndexOffset: 1000, keyboard: false })
        .bindTooltip('¡Estás aquí!', { direction: 'top', offset: [0, -40] })
        .addTo(this.map);
    } else {
      this.meMarker.setLatLng(ll);
      this.accuracyCircle?.setLatLng(ll).setRadius(pos.accuracy);
    }
    if (!this.centeredOnUser && !this.route.snapshot.queryParamMap.get('mission')) {
      this.centeredOnUser = true;
      this.map.setView(ll, 15);
    }
  }

  centerOnMe(): void {
    const pos = this.location.position();
    if (pos) this.map?.flyTo([pos.lat, pos.lng], 16);
    else this.location.locate();
  }

  // ---------- Misiones ----------

  private pinIcon(m: Mission, done: boolean, selected: boolean): L.DivIcon {
    return L.divIcon({
      className: '',
      html: `<div class="mq-pin ${done ? 'done' : ''} ${selected ? 'selected' : ''}"><span>${done ? '✅' : categoryEmoji(m.category)}</span></div>`,
      iconSize: [40, 48],
      iconAnchor: [20, 46],
      popupAnchor: [0, -42],
    });
  }

  private popupContent(p: PlaceView): HTMLElement {
    const m = p.mission;
    const el = document.createElement('div');
    el.className = 'mq-popup';
    if (m.photo_url) {
      const img = document.createElement('img');
      img.className = 'mq-popup-photo';
      img.src = m.photo_url;
      img.alt = m.title;
      img.loading = 'lazy';
      el.appendChild(img);
    }
    const head = document.createElement('div');
    head.className = 'mq-popup-head';
    head.innerHTML = `<span class="mq-popup-emoji"></span><div><strong></strong><div class="mq-popup-meta"></div></div>`;
    head.querySelector('.mq-popup-emoji')!.textContent = categoryEmoji(m.category);
    head.querySelector('strong')!.textContent = m.title;
    head.querySelector('.mq-popup-meta')!.textContent =
      `⭐ ${m.points} pts · 👣 ${p.visits} visitas` + (p.distance !== null ? ` · 📏 ${formatDistance(p.distance)}` : '');
    el.appendChild(head);
    if (m.description) {
      const d = document.createElement('p');
      d.className = 'mq-popup-desc';
      d.textContent = m.description;
      el.appendChild(d);
    }
    const actions = document.createElement('div');
    actions.className = 'mq-popup-actions';
    const go = document.createElement('button');
    go.className = 'btn ghost small';
    go.textContent = '🧭 Cómo llegar';
    go.addEventListener('click', () => this.selectPlace(m, false));
    const btn = document.createElement('button');
    if (p.done) {
      btn.className = 'btn done small';
      btn.textContent = '✅ Visitado';
      btn.disabled = true;
    } else if (p.near) {
      btn.className = 'btn primary small';
      btn.textContent = `🎯 Completar +${m.points}`;
    } else {
      btn.className = 'btn ghost small';
      btn.textContent = p.distance === null ? '📍 Estoy aquí' : `🚶 A ${formatDistance(p.distance)}`;
      btn.title = `Debes estar a menos de ${COMPLETION_RADIUS_M} m`;
    }
    btn.addEventListener('click', () => this.complete(m));
    actions.append(go, btn);
    el.appendChild(actions);
    return el;
  }

  private renderMarkers(): void {
    if (!this.map) return;
    const places = this.places();
    const selected = this.selectedId();
    const seen = new Set<string>();
    for (const p of places) {
      const m = p.mission;
      seen.add(m.id);
      const icon = this.pinIcon(m, p.done, m.id === selected);
      let marker = this.markers.get(m.id);
      if (!marker) {
        marker = L.marker([m.latitude, m.longitude], { icon })
          .bindPopup(this.popupContent(p), { minWidth: 250, maxWidth: 280 })
          .addTo(this.map);
        marker.on('click', () => this.selectedId.set(m.id));
        this.markers.set(m.id, marker);
      } else {
        marker.setIcon(icon);
        marker.setPopupContent(this.popupContent(p));
      }
    }
    for (const [id, marker] of this.markers) {
      if (!seen.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }
    const focus = this.route.snapshot.queryParamMap.get('mission');
    if (focus && !this.centeredOnMissions) {
      const target = places.find((p) => p.mission.id === focus)?.mission ?? this.store.missions().find((m) => m.id === focus);
      if (target) {
        this.centeredOnMissions = true;
        this.map.setView([target.latitude, target.longitude], 16);
        this.markers.get(target.id)?.openPopup();
      }
    } else if (!this.location.position() && !this.centeredOnMissions && places.length) {
      this.centeredOnMissions = true;
      this.map.fitBounds(L.latLngBounds(places.map((p) => [p.mission.latitude, p.mission.longitude] as L.LatLngTuple)), {
        padding: [30, 30],
        maxZoom: 15,
      });
    }
  }

  // ---------- Ruta ----------

  async selectPlace(m: Mission, scroll = true): Promise<void> {
    this.selectedId.set(m.id);
    this.renderMarkers();
    if (scroll) this.mapBox().nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const pos = this.location.position();
    if (!pos) {
      this.map?.flyTo([m.latitude, m.longitude], 16);
      this.markers.get(m.id)?.openPopup();
      this.toast.show('Activa tu ubicación para ver la ruta hasta este lugar', 'info');
      if (this.location.status() !== 'locating') this.location.locate();
      return;
    }
    await this.drawRoute(pos, m, true);
  }

  private async drawRoute(from: UserPosition, m: Mission, fit: boolean): Promise<void> {
    this.routing.set(true);
    this.routeFrom = { lat: from.lat, lng: from.lng };
    const r = await this.routes.walking(from, { lat: m.latitude, lng: m.longitude });
    this.routing.set(false);
    if (this.selectedId() !== m.id || !this.map) return;
    this.walk.set(r);
    this.routeLine?.remove();
    this.routeLine = L.polyline(r.path, {
      color: '#ff6b4a',
      weight: 6,
      opacity: 0.9,
      dashArray: r.approximate ? '10 10' : undefined,
      lineCap: 'round',
    }).addTo(this.map);
    if (fit) {
      this.map.closePopup();
      const bounds = this.routeLine
        .getBounds()
        .extend([m.latitude, m.longitude])
        .extend([from.lat, from.lng]);
      this.map.fitBounds(bounds, { paddingTopLeft: [40, 110], paddingBottomRight: [40, 50], maxZoom: 17 });
    }
  }

  /** Recalcula la ruta mientras el jugador camina (cada ~40 m). */
  private maybeRefreshRoute(pos: UserPosition | null): void {
    const sel = this.selected();
    if (!pos || !sel || !this.routeFrom || this.routing()) return;
    if (distanceMeters(this.routeFrom.lat, this.routeFrom.lng, pos.lat, pos.lng) < 40) return;
    this.drawRoute(pos, sel.mission, false);
  }

  clearRoute(): void {
    this.selectedId.set(null);
    this.walk.set(null);
    this.routeLine?.remove();
    this.routeLine = undefined;
    this.routeFrom = undefined;
    this.renderMarkers();
  }

  protected fmtDistance(m: number): string {
    return formatDistance(m);
  }
  protected fmtDuration(s: number): string {
    return formatDuration(s);
  }

  // ---------- Completar ----------

  async complete(m: Mission, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    if (!(await this.participant.requireName())) return;
    this.busy.set(m.id);
    try {
      await this.store.completeMission(m.id);
      this.toast.show(`🎉 ¡Lugar visitado! +${m.points} puntos`, 'ok');
      if (this.selectedId() === m.id) this.clearRoute();
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.busy.set(null);
    }
  }

  // ---------- Crear misión ----------

  toggleCreate(): void {
    const next = !this.createMode();
    this.createMode.set(next);
    if (!next) this.clearDraft();
    else {
      this.map?.closePopup();
      const pos = this.location.position();
      if (pos) this.setDraft(pos.lat, pos.lng);
    }
  }

  private setDraft(lat: number, lng: number): void {
    this.draft.set({ lat, lng });
    if (!this.map) return;
    if (!this.draftMarker) {
      this.draftMarker = L.marker([lat, lng], {
        draggable: true,
        zIndexOffset: 2000,
        icon: L.divIcon({
          className: '',
          html: '<div class="mq-pin draft"><span>➕</span></div>',
          iconSize: [40, 48],
          iconAnchor: [20, 46],
        }),
      }).addTo(this.map);
      this.draftMarker.on('dragend', () => {
        const p = this.draftMarker!.getLatLng();
        this.draft.set({ lat: p.lat, lng: p.lng });
      });
    } else {
      this.draftMarker.setLatLng([lat, lng]);
    }
  }

  private clearDraft(): void {
    this.draft.set(null);
    this.draftMarker?.remove();
    this.draftMarker = undefined;
    this.form = { title: '', description: '', points: 10, category: 'lugar' };
  }

  async saveMission(): Promise<void> {
    const d = this.draft();
    if (!d || this.form.title.trim().length < 3) return;
    if (!(await this.participant.requireName())) return;
    this.saving.set(true);
    try {
      const city = this.city();
      const mission = await this.store.createMission({
        title: this.form.title.trim(),
        description: this.form.description.trim(),
        latitude: d.lat,
        longitude: d.lng,
        points: Math.min(100, Math.max(1, Number(this.form.points) || 10)),
        category: this.form.category,
        city: city?.name ?? null,
        country: city?.country ?? null,
      });
      this.clearDraft();
      this.createMode.set(false);
      this.toast.show('📍 Misión publicada para todos los exploradores', 'ok');
      setTimeout(() => this.markers.get(mission.id)?.openPopup(), 80);
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.saving.set(false);
    }
  }
}
