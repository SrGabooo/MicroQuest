import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { ParticipantService } from './participant.service';
import { LocationService } from './location.service';
import { KEYS, readJson, writeItem } from './device-storage';
import {
  LeaderboardEntry,
  Mission,
  MissionCompletion,
  MyVisit,
  NewMission,
  PlaceStat,
  VisitResult,
} from './models';

/** Estado compartido: lugares, visitas, completados y ranking, sincronizado con Supabase Realtime. */
@Injectable({ providedIn: 'root' })
export class QuestStore {
  private readonly supabase = inject(SupabaseService);
  private readonly participant = inject(ParticipantService);
  private readonly location = inject(LocationService);
  private channel?: RealtimeChannel;
  private statsTimer?: ReturnType<typeof setTimeout>;

  readonly missions = signal<Mission[]>([]);
  readonly completions = signal<MissionCompletion[]>([]);
  readonly leaderboard = signal<LeaderboardEntry[]>([]);
  /** Visitas totales por lugar (todos los jugadores). */
  readonly stats = signal<Map<string, PlaceStat>>(new Map());
  /** Mis visitas por lugar: cuántas veces y la última. Se guardan también en el dispositivo. */
  readonly myVisits = signal<Map<string, MyVisit>>(new Map(Object.entries(readJson<Record<string, MyVisit>>(KEYS.visits, {}))));
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  readonly myCompletedIds = computed(
    () =>
      new Set(
        this.completions()
          .filter((c) => c.participant_id === this.participant.id)
          .map((c) => c.mission_id),
      ),
  );

  readonly myPoints = computed(() => {
    const done = this.myCompletedIds();
    return this.missions()
      .filter((m) => done.has(m.id))
      .reduce((sum, m) => sum + (m.points ?? 0), 0);
  });

  /** Jugadores distintos que completaron cada lugar. */
  readonly completionCount = computed(() => {
    const counts = new Map<string, number>();
    for (const c of this.completions()) counts.set(c.mission_id, (counts.get(c.mission_id) ?? 0) + 1);
    return counts;
  });

  /** Lugares recomendados por mí (públicos y privados). */
  readonly myPlaces = computed(() => this.missions().filter((m) => m.created_by === this.participant.id));

  async init(): Promise<void> {
    await this.refresh();
    this.subscribe();
  }

  async refresh(): Promise<void> {
    const db = this.supabase.client;
    const [missions, completions, leaderboard] = await Promise.all([
      db.from('missions').select('*').order('created_at', { ascending: false }),
      db.from('mission_completions').select('*'),
      db.from('leaderboard').select('*').order('total_points', { ascending: false }).limit(50),
      this.refreshStats(),
      this.refreshMyVisits(),
    ]);
    const err = missions.error ?? completions.error ?? leaderboard.error;
    this.error.set(err ? `No se pudo conectar con Supabase: ${err.message}` : null);
    if (missions.data) this.missions.set(missions.data as Mission[]);
    if (completions.data) this.completions.set(completions.data as MissionCompletion[]);
    if (leaderboard.data) this.leaderboard.set(leaderboard.data as LeaderboardEntry[]);
    this.loading.set(false);
  }

  private async refreshStats(): Promise<void> {
    const { data } = await this.supabase.client.from('place_stats').select('*');
    if (data) this.stats.set(new Map((data as PlaceStat[]).map((s) => [s.mission_id, s])));
  }

  private scheduleStats(): void {
    clearTimeout(this.statsTimer);
    this.statsTimer = setTimeout(() => this.refreshStats(), 600);
  }

  private async refreshMyVisits(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('place_visits')
      .select('mission_id, visited_at')
      .eq('participant_id', this.participant.id);
    if (error || !data) return; // sin conexión: se mantiene lo guardado en el dispositivo
    const map = new Map<string, MyVisit>();
    for (const v of data as { mission_id: string; visited_at: string }[]) {
      const cur = map.get(v.mission_id);
      map.set(v.mission_id, {
        count: (cur?.count ?? 0) + 1,
        last: !cur || v.visited_at > cur.last ? v.visited_at : cur.last,
      });
    }
    this.setMyVisits(map);
  }

  private setMyVisits(map: Map<string, MyVisit>): void {
    this.myVisits.set(map);
    writeItem(KEYS.visits, JSON.stringify(Object.fromEntries(map)));
  }

  private async refreshLeaderboard(): Promise<void> {
    const { data } = await this.supabase.client
      .from('leaderboard')
      .select('*')
      .order('total_points', { ascending: false })
      .limit(50);
    if (data) this.leaderboard.set(data as LeaderboardEntry[]);
  }

  private upsertLocal(m: Mission): void {
    this.missions.update((list) => {
      const i = list.findIndex((x) => x.id === m.id);
      if (i === -1) return [m, ...list];
      const copy = [...list];
      copy[i] = { ...copy[i], ...m };
      return copy;
    });
  }

  private subscribe(): void {
    if (this.channel) return;
    this.channel = this.supabase.client
      .channel('microquest-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'missions' }, (p) => this.upsertLocal(p.new as Mission))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'missions' }, (p) => this.upsertLocal(p.new as Mission))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'missions' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (id) this.missions.update((list) => list.filter((m) => m.id !== id || m.created_by === this.participant.id));
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mission_completions' }, (payload) => {
        const c = payload.new as MissionCompletion;
        this.completions.update((list) => [
          ...list.filter((x) => x.id !== c.id && !(x.mission_id === c.mission_id && x.participant_id === c.participant_id)),
          c,
        ]);
        this.refreshLeaderboard();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'place_visits' }, () => this.scheduleStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'participants' }, () => this.refreshLeaderboard())
      .subscribe();
  }

  async createMission(input: NewMission): Promise<Mission> {
    await this.participant.ensureRegistered();
    const { data, error } = await this.supabase.client
      .from('missions')
      .insert({ ...input, created_by: this.participant.id })
      .select()
      .single();
    if (error) throw error;
    const mission = data as Mission;
    this.upsertLocal(mission);
    return mission;
  }

  async setVisibility(id: string, isPublic: boolean): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('missions')
      .update({ is_public: isPublic })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    this.upsertLocal(data as Mission);
  }

  async deleteMission(id: string): Promise<void> {
    const { error } = await this.supabase.client.from('missions').delete().eq('id', id);
    if (error) throw error;
    this.missions.update((list) => list.filter((m) => m.id !== id));
  }

  /**
   * Registra una visita al lugar validando en el servidor que el jugador esté a menos de 100 m.
   * La primera visita suma los puntos; las siguientes suman al contador de visitas.
   */
  async visitPlace(missionId: string): Promise<VisitResult> {
    const pos = await this.location.locate();
    if (!pos) {
      throw new Error('Activa la ubicación del navegador: necesitas estar en el lugar para registrar tu visita.');
    }
    await this.participant.ensureRegistered();
    const { data, error } = await this.supabase.client.rpc('visit_place', {
      p_mission_id: missionId,
      p_participant_id: this.participant.id,
      p_latitude: pos.lat,
      p_longitude: pos.lng,
      p_accuracy: pos.accuracy,
    });
    if (error) throw new Error(error.message);
    const result = data as VisitResult;

    const visits = new Map(this.myVisits());
    visits.set(missionId, { count: result.visit_count, last: new Date().toISOString() });
    this.setMyVisits(visits);
    if (result.first_visit) {
      this.completions.update((list) => [
        ...list,
        {
          id: `local-${missionId}`,
          mission_id: missionId,
          participant_id: this.participant.id,
          completed_at: new Date().toISOString(),
        },
      ]);
    }
    await Promise.all([this.refreshLeaderboard(), this.refreshStats()]);
    return result;
  }

  /** Compatibilidad: completar = registrar visita. */
  async completeMission(missionId: string): Promise<void> {
    await this.visitPlace(missionId);
  }
}
