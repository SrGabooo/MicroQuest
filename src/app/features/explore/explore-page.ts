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
import { ActivatedRoute, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { Mission, categoryEmoji } from '../../core/models';
import { QuestStore } from '../../core/quest-store.service';
import { ParticipantService } from '../../core/participant.service';
import { COMPLETION_RADIUS_M, LocationService, UserPosition } from '../../core/location.service';
import { ToastService } from '../../core/toast.service';
import { CityService } from '../../core/city.service';
import { RouteService, WalkingRoute, formatDuration } from '../../core/route.service';
import { distanceMeters, formatDistance } from '../../core/geo';
import { levelFor } from '../../core/levels';
import { fallbackDescription } from '../../core/place-descriptions';
import { CityPicker } from './city-picker';

/** Radio (m) para considerar que una misión pertenece a la zona del jugador. */
const AREA_RADIUS_M = 15000;

interface PlaceView {
  mission: Mission;
  /** Visitas totales de todos los jugadores. */
  visits: number;
  /** Mis visitas a este lugar. */
  mine: number;
  distance: number | null;
  done: boolean;
  near: boolean;
}

@Component({
  selector: 'mq-explore-page',
  imports: [RouterLink, CityPicker],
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
  private routeLayer?: L.LayerGroup;
  private routeFrom?: { lat: number; lng: number };
  private arrivedNotified: string | null = null;
  private resizeObserver?: ResizeObserver;
  private centeredOnUser = false;
  private centeredOnMissions = false;
  private prevLevel: { city: string; level: number } | null = null;

  protected readonly emoji = categoryEmoji;
  protected readonly radius = COMPLETION_RADIUS_M;
  protected readonly city = this.cityService.city;
  protected readonly browsing = this.cityService.browsing;
  protected readonly pickerOpen = signal(false);
  /** Ciudad cuyos lugares hay que encuadrar cuando lleguen. */
  private fitCityPending: string | null = null;
  protected readonly selectedId = signal<string | null>(null);
  protected readonly walk = signal<WalkingRoute | null>(null);
  protected readonly routing = signal(false);
  protected readonly busy = signal<string | null>(null);

  /** Misiones de la ciudad actual (por nombre de ciudad o cercanía). */
  protected readonly cityMissions = computed(() => {
    const city = this.city();
    const pos = this.location.position();
    // Viendo otra ciudad: se filtra alrededor de esa ciudad, no de la posición del jugador
    const cityCenter = city ? { lat: city.lat, lng: city.lng } : null;
    const center = this.browsing() ? cityCenter : (pos ?? cityCenter);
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
    const stats = this.store.stats();
    const mine = this.store.myVisits();
    const tolerance = COMPLETION_RADIUS_M + Math.min(pos?.accuracy ?? 0, 50);
    return this.cityMissions()
      .map((m) => {
        const distance = pos ? distanceMeters(pos.lat, pos.lng, m.latitude, m.longitude) : null;
        return {
          mission: m,
          visits: stats.get(m.id)?.total_visits ?? 0,
          mine: mine.get(m.id)?.count ?? 0,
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
    // Al cambiar de ciudad, el mapa viaja hasta ella
    effect(() => {
      const city = this.city();
      const browsing = this.browsing();
      untracked(() => this.focusCity(city, browsing));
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

  private pinIcon(m: Mission, done: boolean, selected: boolean, dim: boolean): L.DivIcon {
    const lock = m.is_public === false ? '<i class="mq-pin-lock">🔒</i>' : '';
    return L.divIcon({
      className: '',
      html: `<div class="mq-pin ${done ? 'done' : ''} ${selected ? 'selected' : ''} ${dim ? 'dim' : ''}"><span>${done ? '✅' : categoryEmoji(m.category)}</span>${lock}</div>`,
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
      `⭐ ${m.points} pts · 👣 ${p.visits} visitas` +
      (p.mine ? ` · tú: ${p.mine}` : '') +
      (p.distance !== null ? ` · 📏 ${formatDistance(p.distance)}` : '');
    el.appendChild(head);
    const d = document.createElement('p');
    d.className = 'mq-popup-desc';
    d.textContent = this.descOf(m);
    el.appendChild(d);
    const actions = document.createElement('div');
    actions.className = 'mq-popup-actions';
    const go = document.createElement('button');
    go.className = 'btn ghost small';
    go.textContent = '🧭 Cómo llegar';
    go.addEventListener('click', () => this.selectPlace(m, false));
    const btn = document.createElement('button');
    if (p.near) {
      btn.className = 'btn primary small';
      btn.textContent = p.done ? '📍 Registrar visita' : `🎯 Completar +${m.points}`;
    } else if (p.done) {
      btn.className = 'btn done small';
      btn.textContent = `✅ Visitado ${p.mine > 1 ? p.mine + ' veces' : ''}`.trim();
      btn.disabled = true;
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
    const routing = !!this.walk();
    const seen = new Set<string>();
    for (const p of places) {
      const m = p.mission;
      seen.add(m.id);
      const icon = this.pinIcon(m, p.done, m.id === selected, routing && m.id !== selected);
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
    if (this.fitCityPending && this.fitCityPending === this.city()?.name && places.length) {
      this.fitCityPending = null;
      this.map.fitBounds(L.latLngBounds(places.map((p) => [p.mission.latitude, p.mission.longitude] as L.LatLngTuple)), {
        padding: [40, 40],
        maxZoom: 15,
      });
    }
    const focus = this.route.snapshot.queryParamMap.get('mission');
    if (focus && !this.centeredOnMissions) {
      const inList = places.find((p) => p.mission.id === focus)?.mission;
      const target = inList ?? this.store.missions().find((m) => m.id === focus);
      if (target && !inList && target.city && target.city !== this.city()?.name) {
        // El lugar es de otra ciudad: se cambia a esa ciudad
        this.cityService.browse({ name: target.city, country: target.country ?? '', lat: target.latitude, lng: target.longitude });
      } else if (target) {
        this.centeredOnMissions = true;
        this.fitCityPending = null;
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

  private focusCity(city: { name: string; lat: number; lng: number } | null, browsing: boolean): void {
    if (!this.map || !city) return;
    if (browsing) {
      this.clearRoute();
      this.map.closePopup();
      this.map.setView([city.lat, city.lng], 13);
      this.fitCityPending = city.name;
      this.renderMarkers();
    } else {
      this.fitCityPending = null;
      const pos = this.location.position();
      if (pos && this.centeredOnUser) this.map.setView([pos.lat, pos.lng], 15);
    }
  }

  protected openPicker(): void {
    this.pickerOpen.set(true);
  }

  async selectPlace(m: Mission, scroll = true): Promise<void> {
    this.selectedId.set(m.id);
    this.renderMarkers();
    if (scroll) this.mapBox().nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const pos = this.location.position();
    // Lugar lejano (otra ciudad): se muestra en el mapa sin ruta a pie
    if (pos && distanceMeters(pos.lat, pos.lng, m.latitude, m.longitude) > 50000) {
      this.walk.set(null);
      this.routeLayer?.remove();
      this.routeLayer = undefined;
      this.map?.flyTo([m.latitude, m.longitude], 16);
      setTimeout(() => this.markers.get(m.id)?.openPopup(), 400);
      this.toast.show(`📍 ${m.title} está en ${m.city ?? 'otra ciudad'}. Ve allí para registrar tu visita.`, 'info');
      return;
    }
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

    this.routeLayer?.remove();
    const layer = L.layerGroup();
    const dest: L.LatLngTuple = [m.latitude, m.longitude];
    // Borde blanco + línea coral + flujo animado hacia el destino
    L.polyline(r.path, { color: '#ffffff', weight: 12, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer);
    L.polyline(r.path, {
      color: '#ff6b4a',
      weight: 7,
      opacity: 1,
      lineCap: 'round',
      lineJoin: 'round',
      dashArray: r.approximate ? '12 12' : undefined,
      interactive: false,
    }).addTo(layer);
    if (!r.approximate) {
      L.polyline(r.path, { color: '#ffffff', weight: 3, opacity: 0.9, dashArray: '2 14', className: 'mq-route-flow', interactive: false }).addTo(layer);
    }
    // Último tramo a pie desde la calle hasta el lugar
    const end = r.path[r.path.length - 1];
    if (end && distanceMeters(end[0], end[1], dest[0], dest[1]) > 15) {
      L.polyline([end, dest], { color: '#ff6b4a', weight: 4, dashArray: '4 8', opacity: 0.9, interactive: false }).addTo(layer);
    }
    // Salida y llegada
    L.marker([from.lat, from.lng], {
      icon: L.divIcon({ className: '', html: '<div class="mq-route-start">Salida</div>', iconSize: [56, 22], iconAnchor: [28, -32] }),
      interactive: false,
      zIndexOffset: 900,
    }).addTo(layer);
    L.marker(dest, {
      icon: L.divIcon({ className: '', html: '<div class="mq-route-flag">🏁<span>Llegada</span></div>', iconSize: [70, 64], iconAnchor: [14, 108] }),
      interactive: false,
      zIndexOffset: 1500,
    }).addTo(layer);
    layer.addTo(this.map);
    this.routeLayer = layer;
    this.renderMarkers();

    if (fit) {
      this.map.closePopup();
      const bounds = L.latLngBounds(r.path).extend(dest).extend([from.lat, from.lng]);
      this.map.fitBounds(bounds, { paddingTopLeft: [50, 170], paddingBottomRight: [50, 70], maxZoom: 17 });
    }
  }

  /** Recalcula la ruta mientras el jugador camina (cada ~40 m). */
  private maybeRefreshRoute(pos: UserPosition | null): void {
    const sel = this.selected();
    if (!pos || !sel || !this.routeFrom || this.routing()) return;
    if (sel.near && this.arrivedNotified !== sel.mission.id) {
      this.arrivedNotified = sel.mission.id;
      this.toast.show(`🏁 ¡Llegaste a ${sel.mission.title}! Registra tu visita`, 'ok');
    }
    if (distanceMeters(this.routeFrom.lat, this.routeFrom.lng, pos.lat, pos.lng) < 40) return;
    this.drawRoute(pos, sel.mission, false);
  }

  clearRoute(): void {
    this.selectedId.set(null);
    this.walk.set(null);
    this.routeLayer?.remove();
    this.routeLayer = undefined;
    this.routeFrom = undefined;
    this.renderMarkers();
  }

  /** Descripción corta del lugar (o una según su tipo si no tiene). */
  protected descOf(m: Mission): string {
    return m.description?.trim() || fallbackDescription(m, m.city ?? this.city()?.name ?? 'tu ciudad');
  }

  protected fmtDistance(m: number): string {
    return formatDistance(m);
  }
  protected fmtDuration(s: number): string {
    return formatDuration(s);
  }

  /** Enlace para seguir la ruta paso a paso en Google Maps. */
  protected externalRoute(m: Mission): string {
    const pos = this.location.position();
    const origin = pos ? `&origin=${pos.lat},${pos.lng}` : '';
    return `https://www.google.com/maps/dir/?api=1${origin}&destination=${m.latitude},${m.longitude}&travelmode=walking`;
  }

  // ---------- Completar ----------

  async complete(m: Mission, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    if (!(await this.participant.requireName())) return;
    this.busy.set(m.id);
    try {
      const r = await this.store.visitPlace(m.id);
      this.toast.show(
        r.first_visit ? `🎉 ¡Lugar visitado! +${r.points} puntos` : `📍 Visita registrada · llevas ${r.visit_count} visitas aquí`,
        'ok',
      );
      if (this.selectedId() === m.id) this.clearRoute();
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.busy.set(null);
    }
  }
}
