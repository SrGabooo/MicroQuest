import { Component, OnInit, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ParticipantService } from './core/participant.service';
import { QuestStore } from './core/quest-store.service';
import { NameDialog } from './shared/name-dialog';
import { ToastHost } from './shared/toast-host';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NameDialog, ToastHost],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  protected readonly participant = inject(ParticipantService);
  protected readonly store = inject(QuestStore);

  ngOnInit(): void {
    this.store.init();
  }
}
