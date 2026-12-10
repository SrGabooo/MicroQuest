import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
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
import { distanceMeters, formatDistance } from '../../core/geo';

const DEFAULT_CENTER: L.LatLngTuple = [19.4326, -99.1332];

@Component({
  selector: 'mq-map-page',
  imports: [FormsModule],
  templateUrl: './map-page.html',
  styleUrl: './map-page.scss',
})
export class MapPage implements AfterViewInit, OnDestroy {
  private readonly store = inject(QuestStore);
  private readonly participant = inject(ParticipantService);
  private readonly location = inject(LocationService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  private readonly mapEl = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private markers = new Map<string, L.Marker>();
  private draftMarker?: L.Marker;
  private userMarker?: L.CircleMarker;
  private centeredOnce = false;

  protected readonly categories = CATEGORIES;
  protected readonly createMode = signal(false);
  protected readonly draft = signal<{ lat: number; lng: number } | null>(null);
  protected readonly saving = signal(false);
  protected readonly locating = computed(() => this.location.status() === 'locating');
  protected readonly total = computed(() => this.store.missions().length);
  protected readonly done = computed(() => this.store.myCompletedIds().size);

  form = { title: '', description: '', points: 10, category: 'lugar' };

  constructor() {
    effect(() => {
      const missions = this.store.missions();
      const completed = this.store.myCompletedIds();
      const counts = this.store.completionCount();
      const pos = this.location.position();
      this.renderMarkers(missions, completed, counts, pos);
    });
    effect(() => this.drawUser(this.location.position()));
  }

  ngAfterViewInit(): void {
    this.map = L.map(this.mapEl().nativeElement, { zoomControl: false }).setView(DEFAULT_CENTER, 13);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => {
      if (!this.createMode()) return;
      this.setDraft(e.latlng.lat, e.latlng.lng);
    });

    this.renderMarkers(
      this.store.missions(),
      this.store.myCompletedIds(),
      this.store.completionCount(),
      this.location.position(),
    );
    this.drawUser(this.location.position());
    setTimeout(() => this.map?.invalidateSize(), 0);
  }

  private drawUser(pos: UserPosition | null): void {
    if (!this.map || !pos) return;
    if (!this.userMarker) {
      this.userMarker = L.circleMarker([pos.lat, pos.lng], {
        radius: 9,
        color: '#fff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .bindTooltip('Estás aquí')
        .addTo(this.map);
    } else {
      this.userMarker.setLatLng([pos.lat, pos.lng]);
    }
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }

  private icon(mission: Mission, completed: boolean): L.DivIcon {
    return L.divIcon({
      className: '',
      html: `<div class="mq-pin ${completed ? 'done' : ''}"><span>${completed ? '✅' : categoryEmoji(mission.category)}</span></div>`,
      iconSize: [40, 48],
      iconAnchor: [20, 46],
      popupAnchor: [0, -42],
    });
  }

  private popupContent(
    m: Mission,
    completed: boolean,
    count: number,
    pos: UserPosition | null,
  ): HTMLElement {
    const el = document.createElement('div');
    el.className = 'mq-popup';
    const meters = pos ? distanceMeters(pos.lat, pos.lng, m.latitude, m.longitude) : null;
    const dist = meters !== null ? formatDistance(meters) : null;
    const near = meters !== null && meters <= COMPLETION_RADIUS_M + Math.min(pos?.accuracy ?? 0, 50);
    el.innerHTML = `
      <div class="mq-popup-head">
        <span class="mq-popup-emoji">${categoryEmoji(m.category)}</span>
        <div>
          <strong></strong>
          <div class="mq-popup-meta">⭐ ${m.points} pts · ${count} ${count === 1 ? 'explorador' : 'exploradores'}${dist ? ' · 📏 ' + dist : ''}</div>
        </div>
      </div>
      <p class="mq-popup-desc"></p>
    `;
    el.querySelector('strong')!.textContent = m.title;
    el.querySelector('.mq-popup-desc')!.textContent = m.description ?? '';
    const btn = document.createElement('button');
    if (completed) {
      btn.className = 'btn done full';
      btn.textContent = '✅ Misión completada';
      btn.disabled = true;
    } else if (near) {
      btn.className = 'btn primary full';
      btn.textContent = `🎯 Completar misión (+${m.points})`;
    } else {
      btn.className = 'btn ghost full';
      btn.textContent = meters === null ? '📍 Comprobar mi ubicación' : `🚶 Acércate (estás a ${dist})`;
    }
    btn.addEventListener('click', () => this.complete(m));
    if (!completed) {
      const rule = document.createElement('div');
      rule.className = 'mq-popup-rule';
      rule.textContent = `Debes estar a menos de ${COMPLETION_RADIUS_M} m del lugar para completarla.`;
      el.appendChild(rule);
    }
    el.appendChild(btn);
    return el;
  }

  private renderMarkers(
    missions: Mission[],
    completed: Set<string>,
    counts: Map<string, number>,
    pos: UserPosition | null,
  ): void {
    if (!this.map) return;
    const seen = new Set<string>();
    for (const m of missions) {
      seen.add(m.id);
      const isDone = completed.has(m.id);
      const content = this.popupContent(m, isDone, counts.get(m.id) ?? 0, pos);
      let marker = this.markers.get(m.id);
      if (!marker) {
        marker = L.marker([m.latitude, m.longitude], { icon: this.icon(m, isDone) })
          .bindPopup(content, { minWidth: 240, maxWidth: 280 })
          .addTo(this.map);
        this.markers.set(m.id, marker);
      } else {
        marker.setIcon(this.icon(m, isDone));
        marker.setPopupContent(content);
      }
    }
    for (const [id, marker] of this.markers) {
      if (!seen.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }
    if (!this.centeredOnce && missions.length) {
      this.centeredOnce = true;
      const focus = this.route.snapshot.queryParamMap.get('mission');
      const target = focus ? missions.find((m) => m.id === focus) : undefined;
      if (target) {
        this.map.setView([target.latitude, target.longitude], 16);
        this.markers.get(target.id)?.openPopup();
      } else {
        this.map.fitBounds(L.latLngBounds(missions.map((m) => [m.latitude, m.longitude] as L.LatLngTuple)), {
          padding: [40, 40],
          maxZoom: 15,
        });
      }
    }
  }

  async complete(m: Mission): Promise<void> {
    if (!(await this.participant.requireName())) return;
    try {
      await this.store.completeMission(m.id);
      this.toast.show(`🎉 ¡Misión completada! +${m.points} puntos`, 'ok');
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    }
  }

  toggleCreate(): void {
    const next = !this.createMode();
    this.createMode.set(next);
    if (!next) this.clearDraft();
    else this.map?.closePopup();
  }

  private setDraft(lat: number, lng: number): void {
    this.draft.set({ lat, lng });
    if (!this.map) return;
    // Evita que el panel lateral tape el pin en pantallas anchas
    const pt = this.map.latLngToContainerPoint([lat, lng]);
    const size = this.map.getSize();
    if (size.x > 640 && pt.x > size.x - 370) this.map.panBy([pt.x - (size.x - 370) + 60, 0]);
    if (!this.draftMarker) {
      this.draftMarker = L.marker([lat, lng], {
        draggable: true,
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

  useMyLocationForDraft(): void {
    const pos = this.location.position();
    if (pos) {
      this.setDraft(pos.lat, pos.lng);
      this.map?.setView([pos.lat, pos.lng], 16);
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
      const mission = await this.store.createMission({
        title: this.form.title.trim(),
        description: this.form.description.trim(),
        latitude: d.lat,
        longitude: d.lng,
        points: Math.min(100, Math.max(1, Number(this.form.points) || 10)),
        category: this.form.category,
      });
      this.clearDraft();
      this.createMode.set(false);
      this.toast.show('📍 Misión publicada para todos los exploradores', 'ok');
      setTimeout(() => this.markers.get(mission.id)?.openPopup(), 50);
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.saving.set(false);
    }
  }

  async locateMe(): Promise<void> {
    const pos = await this.location.locate();
    if (pos) this.map?.flyTo([pos.lat, pos.lng], 15);
    else this.toast.show('No se pudo obtener tu ubicación', 'error');
  }
}
