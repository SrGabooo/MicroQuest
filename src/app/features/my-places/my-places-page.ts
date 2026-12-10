import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { CATEGORIES, Mission, categoryEmoji } from '../../core/models';
import { QuestStore } from '../../core/quest-store.service';
import { ToastService } from '../../core/toast.service';
import { fallbackDescription } from '../../core/place-descriptions';

type Tab = 'visitados' | 'recomendados';

/** Mis lugares: los que he visitado (y cuántas veces) y los que he recomendado. */
@Component({
  selector: 'mq-my-places-page',
  imports: [RouterLink, DatePipe],
  templateUrl: './my-places-page.html',
  styleUrl: './my-places-page.scss',
})
export class MyPlacesPage {
  protected readonly store = inject(QuestStore);
  private readonly toast = inject(ToastService);
  protected readonly emoji = categoryEmoji;
  protected readonly tab = signal<Tab>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('tab') === 'recomendados' ? 'recomendados' : 'visitados',
  );
  protected readonly busy = signal<string | null>(null);

  protected readonly visited = computed(() => {
    const byId = new Map(this.store.missions().map((m) => [m.id, m]));
    return [...this.store.myVisits().entries()]
      .map(([id, v]) => ({ mission: byId.get(id), ...v }))
      .filter((v): v is { mission: Mission; count: number; last: string } => !!v.mission)
      .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
  });

  protected readonly totalVisits = computed(() => this.visited().reduce((s, v) => s + v.count, 0));

  protected readonly recommended = computed(() =>
    [...this.store.myPlaces()].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );

  protected typeLabel(value: string | null): string {
    return CATEGORIES.find((c) => c.value === value)?.label ?? 'Lugar';
  }

  protected descOf(m: Mission): string {
    return m.description?.trim() || fallbackDescription(m, m.city ?? 'tu ciudad');
  }

  protected visitsOf(id: string): number {
    return this.store.stats().get(id)?.total_visits ?? 0;
  }

  async toggleVisibility(m: Mission): Promise<void> {
    this.busy.set(m.id);
    try {
      await this.store.setVisibility(m.id, !m.is_public);
      this.toast.show(m.is_public ? '🔒 Ahora solo tú ves este lugar' : '🌎 Ahora todos pueden ver este lugar', 'ok');
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.busy.set(null);
    }
  }

  async remove(m: Mission): Promise<void> {
    if (!confirm(`¿Eliminar "${m.title}"? Esta acción no se puede deshacer.`)) return;
    this.busy.set(m.id);
    try {
      await this.store.deleteMission(m.id);
      this.toast.show('Lugar eliminado', 'info');
    } catch (e) {
      this.toast.show((e as Error).message, 'error');
    } finally {
      this.busy.set(null);
    }
  }
}
