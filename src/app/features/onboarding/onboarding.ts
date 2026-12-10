import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ParticipantService } from '../../core/participant.service';
import { LocationService } from '../../core/location.service';

/** Bienvenida: 1) nickname, 2) activar ubicación en tiempo real. */
@Component({
  selector: 'mq-onboarding',
  imports: [FormsModule],
  templateUrl: './onboarding.html',
  styleUrl: './onboarding.scss',
})
export class Onboarding {
  protected readonly participant = inject(ParticipantService);
  protected readonly location = inject(LocationService);

  protected readonly step = computed(() => (this.participant.hasName() ? 'location' : 'nick'));
  protected nick = '';
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  async saveNick(): Promise<void> {
    const clean = this.nick.trim();
    if (clean.length < 2) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.participant.setName(clean);
    } catch (e) {
      this.error.set('No se pudo guardar tu nickname. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      this.saving.set(false);
    }
  }

  async enableLocation(): Promise<void> {
    await this.location.locate();
  }

  skip(): void {
    this.location.skipped.set(true);
  }
}
