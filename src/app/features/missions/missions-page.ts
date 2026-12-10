import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { CATEGORIES, Mission, categoryEmoji } from '../../core/models';
import { QuestStore } from '../../core/quest-store.service';
import { ParticipantService } from '../../core/participant.service';
import { COMPLETION_RADIUS_M, LocationService } from '../../core/location.service';
import { ToastService } from '../../core/toast.service';
import { distanceMeters, formatDistance } from '../../core/geo';
import { fallbackDescription } from '../../core/place-descriptions';

type Filter = 'todas' | 'pendientes' | 'completadas';

@Component({
  selector: 'mq-missions-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './missions-page.html',
  styleUrl: './missions-page.scss',
})
export class MissionsPage {
  protected readonly store = inject(QuestStore);
  private readonly participant = inject(ParticipantService);
  protected readonly location = inject(LocationService);
  private readonly toast = inject(ToastService);

  protected readonly radius = COMPLETION_RADIUS_M;
  protected readonly categories = CATEGORIES;
  protected readonly emoji = categoryEmoji;
  protected readonly filter = signal<Filter>('todas');
  protected readonly category = signal<string>('');
  protected readonly query = signal('');
  protected readonly busy = signal<string | null>(null);

  protected readonly list = computed(() => {
    const done = this.store.myCompletedIds();
    const pos = this.location.position();
    const q = this.query().trim().toLowerCase();
    const f = this.filter();
    const cat = this.category();
    let items = this.store.missions().map((m) => ({
      mission: m,
      done: done.has(m.id),
      count: this.store.completionCount().get(m.id) ?? 0,
      distance: pos ? distanceMeters(pos.lat, pos.lng, m.latitude, m.longitude) : null,
    }))
      .map((i) => ({
        ...i,
        near: i.distance !== null && i.distance <= COMPLETION_RADIUS_M + Math.min(pos?.accuracy ?? 0, 50),
      }));
    if (f === 'pendientes') items = items.filter((i) => !i.done);
    if (f === 'completadas') items = items.filter((i) => i.done);
    if (cat) items = items.filter((i) => i.mission.category === cat);
    if (q) items = items.filter((i) => `${i.mission.title} ${i.mission.description ?? ''}`.toLowerCase().includes(q));
    if (pos) items.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
    return items;
  });

  protected descOf(m: Mission): string {
    return m.description?.trim() || fallbackDescription(m, m.city ?? 'tu ciudad');
  }

  protected fmt(d: number | null): string {
    return d === null ? '' : formatDistance(d);
  }

  async complete(m: Mission): Promise<void> {
    if (!(await this.participant.requireName())) return;
    this.busy.set(m.id);
    try {
      await this.store.completeMission(m.id);
      this.toast.show(`🎉 ¡Misión completada! +${m.points} puntos`, 'ok');
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.busy.set(null);
    }
  }
}
