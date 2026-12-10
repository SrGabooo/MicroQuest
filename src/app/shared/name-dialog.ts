import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ParticipantService } from '../core/participant.service';

@Component({
  selector: 'mq-name-dialog',
  imports: [FormsModule],
  template: `
    <div class="backdrop" (click)="cancel()">
      <form class="dialog card" (click)="$event.stopPropagation()" (ngSubmit)="save()">
        <div class="dialog-emoji">🧭</div>
        <h2>Tu nickname</h2>
        <p class="muted">Está guardado en este dispositivo y aparece en la clasificación.</p>
        <input
          name="name"
          [(ngModel)]="name"
          placeholder="Ej. Ana Exploradora"
          maxlength="30"
          minlength="2"
          required
          autofocus
        />
        @if (error()) {
          <p class="error-text">{{ error() }}</p>
        }
        @if (participant.hasName()) {
          <button type="button" class="link-btn" (click)="logout()">Salir y entrar con otro usuario</button>
        }
        <div class="row-end">
          <button type="button" class="btn ghost" (click)="cancel()">Ahora no</button>
          <button type="submit" class="btn primary" [disabled]="saving() || name.trim().length < 2">
            {{ saving() ? 'Guardando…' : '¡Empezar a explorar!' }}
          </button>
        </div>
      </form>
    </div>
  `,
})
export class NameDialog {
  protected readonly participant = inject(ParticipantService);
  name = this.participant.displayName() ?? '';
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  async save(): Promise<void> {
    if (this.name.trim().length < 2) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.participant.setName(this.name);
      this.participant.closePrompt(true);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  logout(): void {
    if (confirm('¿Salir de este usuario en este dispositivo? Tus puntos quedan guardados en el ranking.')) {
      this.participant.logout();
    }
  }

  cancel(): void {
    this.participant.closePrompt(false);
  }
}
