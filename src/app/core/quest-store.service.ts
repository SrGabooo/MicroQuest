import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { ParticipantService } from './participant.service';
import { LeaderboardEntry, Mission, MissionCompletion, NewMission } from './models';

/** Estado compartido de misiones, completados y ranking, sincronizado con Supabase Realtime. */
@Injectable({ providedIn: 'root' })
export class QuestStore {
  private readonly supabase = inject(SupabaseService);
  private readonly participant = inject(ParticipantService);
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

  async completeMission(missionId: string): Promise<void> {
    if (this.myCompletedIds().has(missionId)) return;
    await this.participant.ensureRegistered();
    const { data, error } = await this.supabase.client
      .from('mission_completions')
      .insert({ mission_id: missionId, participant_id: this.participant.id })
      .select()
      .single();
    if (error && error.code !== '23505') throw error;
    if (data) {
      const c = data as MissionCompletion;
      this.completions.update((list) => (list.some((x) => x.id === c.id) ? list : [...list, c]));
    }
    await this.refreshLeaderboard();
  }
}
