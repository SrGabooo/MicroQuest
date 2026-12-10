import { Component, computed, inject } from '@angular/core';
import { QuestStore } from '../../core/quest-store.service';
import { ParticipantService } from '../../core/participant.service';

@Component({
  selector: 'mq-ranking-page',
  templateUrl: './ranking-page.html',
  styleUrl: './ranking-page.scss',
})
export class RankingPage {
  protected readonly store = inject(QuestStore);
  protected readonly participant = inject(ParticipantService);

  protected readonly ranked = computed(() =>
    this.store
      .leaderboard()
      .filter((e) => e.total_points > 0 || e.participant_id === this.participant.id)
      .sort((a, b) => b.total_points - a.total_points || b.missions_completed - a.missions_completed),
  );
  protected readonly podium = computed(() => this.ranked().slice(0, 3));
  protected readonly rest = computed(() => this.ranked().slice(3));
  protected readonly myRank = computed(() => {
    const i = this.ranked().findIndex((e) => e.participant_id === this.participant.id);
    return i >= 0 ? i + 1 : null;
  });

  protected readonly medals = ['🥇', '🥈', '🥉'];

  protected initials(name: string): string {
    return name
      .split(/\s+/)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
}
