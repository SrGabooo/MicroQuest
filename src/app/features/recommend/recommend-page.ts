import { AfterViewInit, Component, ElementRef, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { PLACE_TYPES } from '../../core/models';
import { QuestStore } from '../../core/quest-store.service';
import { ParticipantService } from '../../core/participant.service';
import { LocationService } from '../../core/location.service';
import { CityService } from '../../core/city.service';
import { ToastService } from '../../core/toast.service';

/** Recomendar un lugar: nombre, tipo, ubicación en el mapa y si lo ven los demás. */
@Component({
  selector: 'mq-recommend-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './recommend-page.html',
  styleUrl: './recommend-page.scss',
})
export class RecommendPage implements AfterViewInit, OnDestroy {
  private readonly store = inject(QuestStore);
  private readonly participant = inject(ParticipantService);
  protected readonly location = inject(LocationService);
  protected readonly cityService = inject(CityService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  private readonly mapEl = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private map?: L.Map;
  private pin?: L.Marker;
  private resizeObserver?: ResizeObserver;
  private placedByUser = false;

  protected readonly types = PLACE_TYPES;
  protected readonly point = signal<{ lat: number; lng: number } | null>(null);
  protected readonly saving = signal(false);
  form = { title: '', description: '', type: '', isPublic: false };

  constructor() {
    // Mientras el jugador no mueva el pin, sigue su ubicación actual
    effect(() => {
      const pos = this.location.position();
      if (pos) untracked(() => !this.placedByUser && this.setPoint(pos.lat, pos.lng, true));
    });
  }

  ngAfterViewInit(): void {
    const pos = this.location.position();
    const city = this.cityService.detected();
    const center: L.LatLngTuple = pos ? [pos.lat, pos.lng] : city ? [city.lat, city.lng] : [5, -70];
    this.map = L.map(this.mapEl().nativeElement, { zoomControl: true }).setView(center, pos || city ? 16 : 3);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.map);
    this.map.on('click', (e: L.LeafletMouseEvent) => {
      this.placedByUser = true;
      this.setPoint(e.latlng.lat, e.latlng.lng, false);
    });
    this.resizeObserver = new ResizeObserver(() => this.map?.invalidateSize({ pan: false }));
    this.resizeObserver.observe(this.mapEl().nativeElement);
    if (pos) this.setPoint(pos.lat, pos.lng, true);
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.map?.remove();
  }

  private setPoint(lat: number, lng: number, recenter: boolean): void {
    this.point.set({ lat, lng });
    if (!this.map) return;
    if (!this.pin) {
      this.pin = L.marker([lat, lng], {
        draggable: true,
        icon: L.divIcon({
          className: '',
          html: '<div class="mq-pin draft"><span>⭐</span></div>',
          iconSize: [40, 48],
          iconAnchor: [20, 46],
        }),
      }).addTo(this.map);
      this.pin.on('dragend', () => {
        this.placedByUser = true;
        const p = this.pin!.getLatLng();
        this.point.set({ lat: p.lat, lng: p.lng });
      });
    } else {
      this.pin.setLatLng([lat, lng]);
    }
    if (recenter) this.map.setView([lat, lng], Math.max(this.map.getZoom(), 16));
  }

  async useMyLocation(): Promise<void> {
    const pos = await this.location.locate();
    if (!pos) {
      this.toast.show('No se pudo obtener tu ubicación', 'error');
      return;
    }
    this.placedByUser = false;
    this.setPoint(pos.lat, pos.lng, true);
  }

  protected canSave(): boolean {
    return this.form.title.trim().length >= 3 && !!this.form.type && !!this.point() && !this.saving();
  }

  async save(): Promise<void> {
    const p = this.point();
    if (!p || !this.canSave()) return;
    if (!(await this.participant.requireName())) return;
    this.saving.set(true);
    try {
      const city = this.cityService.detected();
      await this.store.createMission({
        title: this.form.title.trim(),
        description: this.form.description.trim(),
        latitude: p.lat,
        longitude: p.lng,
        points: 10,
        category: this.form.type,
        city: city?.name ?? null,
        country: city?.country ?? null,
        source: 'user',
        is_public: this.form.isPublic,
      });
      this.toast.show(
        this.form.isPublic ? '🌎 Lugar guardado y visible para todos los exploradores' : '🔒 Lugar guardado en tus lugares (privado)',
        'ok',
      );
      this.router.navigate(['/mis-lugares'], { queryParams: { tab: 'recomendados' } });
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.saving.set(false);
    }
  }
}
