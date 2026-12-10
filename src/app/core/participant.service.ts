import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';

const ID_KEY = 'microquest.participantId';
const NAME_KEY = 'microquest.displayName';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* almacenamiento no disponible */
  }
}

/** Identidad ligera del jugador: un uuid guardado en el navegador más un nombre visible. */
@Injectable({ providedIn: 'root' })
export class ParticipantService {
  private readonly supabase = inject(SupabaseService);

  readonly id: string = safeGet(ID_KEY) ?? this.createId();
  private registered = false;
  readonly displayName = signal<string | null>(safeGet(NAME_KEY));
  readonly hasName = computed(() => !!this.displayName());

  /** Diálogo para pedir el nombre (lo muestra el shell de la app). */
  readonly promptOpen = signal(false);
  private pending: ((ok: boolean) => void)[] = [];

  /** Devuelve true si el jugador ya tiene nombre o lo elige en el diálogo. */
  requireName(): Promise<boolean> {
    if (this.hasName()) return Promise.resolve(true);
    this.promptOpen.set(true);
    return new Promise((resolve) => this.pending.push(resolve));
  }

  closePrompt(ok: boolean): void {
    this.promptOpen.set(false);
    const waiting = this.pending;
    this.pending = [];
    waiting.forEach((r) => r(ok));
  }

  private createId(): string {
    const id = crypto.randomUUID();
    safeSet(ID_KEY, id);
    return id;
  }

  async setName(name: string): Promise<void> {
    const clean = name.trim().slice(0, 30);
    const { error } = await this.supabase.client
      .from('participants')
      .upsert({ id: this.id, display_name: clean }, { onConflict: 'id' });
    if (error) throw error;
    safeSet(NAME_KEY, clean);
    this.displayName.set(clean);
    this.registered = true;
  }

  /** Garantiza que el participante exista en la base antes de crear o completar misiones. */
  async ensureRegistered(): Promise<void> {
    const name = this.displayName();
    if (!name) throw new Error('Elige un nombre de explorador primero.');
    if (!this.registered) await this.setName(name);
  }
}
