import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { ParticipantService } from './participant.service';
import { LocationService } from './location.service';
import { LeaderboardEntry, Mission, MissionCompletion, NewMission } from './models';

/** Estado compartido de misiones, completados y ranking, sincronizado con Supabase Realtime. */
@Injectable({ providedIn: 'root' })
export class QuestStore {
  private readonly supabase = inject(SupabaseService);
  private readonly participant = inject(ParticipantService);
  private readonly location = inject(LocationService);
  private channel?: RealtimeChannel;

  readonly missions = signal<Mission[]>([]);
  readonly completions = signal<MissionCompletion[]>([]);
  readonly leaderboard = signal<LeaderboardEntry[]>([]);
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

  readonly completionCount = computed(() => {
    const counts = new Map<string, number>();
    for (const c of this.completions()) counts.set(c.mission_id, (counts.get(c.mission_id) ?? 0) + 1);
    return counts;
  });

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
    ]);
    const err = missions.error ?? completions.error ?? leaderboard.error;
    this.error.set(err ? `No se pudo conectar con Supabase: ${err.message}` : null);
    if (missions.data) this.missions.set(missions.data as Mission[]);
    if (completions.data) this.completions.set(completions.data as MissionCompletion[]);
    if (leaderboard.data) this.leaderboard.set(leaderboard.data as LeaderboardEntry[]);
    this.loading.set(false);
  }

  private async refreshLeaderboard(): Promise<void> {
    const { data } = await this.supabase.client
      .from('leaderboard')
      .select('*')
      .order('total_points', { ascending: false })
      .limit(50);
    if (data) this.leaderboard.set(data as LeaderboardEntry[]);
  }

  private subscribe(): void {
    if (this.channel) return;
    this.channel = this.supabase.client
      .channel('microquest-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'missions' }, (payload) => {
        const m = payload.new as Mission;
        this.missions.update((list) => (list.some((x) => x.id === m.id) ? list : [m, ...list]));
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mission_completions' }, (payload) => {
        const c = payload.new as MissionCompletion;
        this.completions.update((list) => (list.some((x) => x.id === c.id) ? list : [...list, c]));
        this.refreshLeaderboard();
      })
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
    this.missions.update((list) => (list.some((x) => x.id === mission.id) ? list : [mission, ...list]));
    return mission;
  }

  /**
   * Completa una misión validando la distancia en el servidor (función complete_mission en Supabase).
   * Pide una ubicación fresca antes de enviar.
   */
  async completeMission(missionId: string): Promise<void> {
    if (this.myCompletedIds().has(missionId)) return;
    const pos = await this.location.locate();
    if (!pos) {
      throw new Error('Activa la ubicación del navegador: necesitas estar en el lugar para completar la misión.');
    }
    await this.participant.ensureRegistered();
    const { data, error } = await this.supabase.client.rpc('complete_mission', {
      p_mission_id: missionId,
      p_participant_id: this.participant.id,
      p_latitude: pos.lat,
      p_longitude: pos.lng,
      p_accuracy: pos.accuracy,
    });
    if (error) throw new Error(error.message);
    if (data) {
      const c = data as MissionCompletion;
      this.completions.update((list) => (list.some((x) => x.id === c.id) ? list : [...list, c]));
    }
    await this.refreshLeaderboard();
  }
}
