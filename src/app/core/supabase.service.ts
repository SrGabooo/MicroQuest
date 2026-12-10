import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import { deviceParticipantId } from './device-storage';

/** Cliente único de Supabase. Envía el id del jugador para que RLS le muestre sus lugares privados. */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly participantId = deviceParticipantId();
  readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
    auth: { persistSession: false },
    global: { headers: { 'x-participant-id': this.participantId } },
  });
}
