import { Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ParticipantService } from './core/participant.service';
import { QuestStore } from './core/quest-store.service';
import { LocationService } from './core/location.service';
import { NameDialog } from './shared/name-dialog';
import { ToastHost } from './shared/toast-host';
import { Onboarding } from './features/onboarding/onboarding';
import { ToastService } from './core/toast.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NameDialog, ToastHost, Onboarding],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  protected readonly participant = inject(ParticipantService);
  protected readonly store = inject(QuestStore);
  protected readonly location = inject(LocationService);
  private readonly toast = inject(ToastService);

  /**
   * La bienvenida se muestra hasta tener nickname y ubicación (o que el jugador la omita).
   * Un jugador guardado en el dispositivo que ya activó la ubicación entra directo.
   */
  protected readonly showOnboarding = computed(() => {
    if (!this.participant.hasName()) return true;
    if (this.location.status() === 'ok' || this.location.skipped()) return false;
    if (this.location.rememberedOn() && this.location.status() !== 'denied') return false;
    return true;
  });

  async ngOnInit(): Promise<void> {
    this.store.init();
    if (!this.participant.hasName()) return;
    if (this.participant.returning) {
      this.toast.show(`👋 ¡Bienvenido de nuevo, ${this.participant.displayName()}!`, 'info');
    }
    // Ubicación recordada en el dispositivo o permiso ya concedido: se activa sola
    if (this.location.rememberedOn() || (await this.location.alreadyGranted())) {
      this.location.locate();
    }
  }
}
