import { Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ParticipantService } from './core/participant.service';
import { QuestStore } from './core/quest-store.service';
import { LocationService } from './core/location.service';
import { NameDialog } from './shared/name-dialog';
import { ToastHost } from './shared/toast-host';
import { Onboarding } from './features/onboarding/onboarding';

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

  /** La bienvenida se muestra hasta tener nickname y ubicación (o que el jugador la omita). */
  protected readonly showOnboarding = computed(
    () => !this.participant.hasName() || (this.location.status() !== 'ok' && !this.location.skipped()),
  );

  async ngOnInit(): Promise<void> {
    this.store.init();
    // Si ya tenía nickname y el navegador recuerda el permiso, entra directo
    if (this.participant.hasName() && (await this.location.alreadyGranted())) {
      this.location.locate();
    }
  }
}
