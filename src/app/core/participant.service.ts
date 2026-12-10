import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { KEYS, readItem, writeItem } from './device-storage';

/**
 * Jugador guardado en el dispositivo: uuid + nickname en localStorage.
 * Al volver a entrar se recupera automáticamente sin pedir el nickname otra vez.
 */
@Injectable({ providedIn: 'root' })
export class ParticipantService {
  private readonly supabase = inject(SupabaseService);
  private registered = false;

  readonly id: string = this.supabase.participantId;
  readonly displayName = signal<string | null>(readItem(KEYS.displayName));
  readonly hasName = computed(() => !!this.displayName());
  /** true si el jugador ya estaba guardado en este dispositivo al abrir la app. */
  readonly returning = !!readItem(KEYS.displayName);

  /** Diálogo para cambiar el nombre (lo muestra el shell de la app). */
  readonly promptOpen = signal(false);
  private pending: ((ok: boolean) => void)[] = [];

  constructor() {
    // Si el jugador ya existe en el dispositivo, se asegura su registro en la base (sin bloquear la UI)
    if (this.hasName()) this.ensureRegistered().catch(() => {});
  }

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

  async setName(name: string): Promise<void> {
    const clean = name.trim().slice(0, 30);
    const { error } = await this.supabase.client
      .from('participants')
      .upsert({ id: this.id, display_name: clean }, { onConflict: 'id' });
    if (error) throw error;
    writeItem(KEYS.displayName, clean);
    this.displayName.set(clean);
    this.registered = true;
  }

  async ensureRegistered(): Promise<void> {
    const name = this.displayName();
    if (!name) throw new Error('Elige un nickname primero.');
    if (!this.registered) await this.setName(name);
  }

  /** Cierra la sesión en este dispositivo y empieza como jugador nuevo. */
  logout(): void {
    writeItem(KEYS.displayName, null);
    writeItem(KEYS.participantId, null);
    writeItem(KEYS.locationEnabled, null);
    writeItem(KEYS.visits, null);
    location.reload();
  }
}
