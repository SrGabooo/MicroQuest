-- Visitas repetidas, lugares recomendados privados/públicos.

-- Participante que hace la petición (cabecera x-participant-id enviada por la app).
-- Sin cuentas: el uuid aleatorio guardado en el dispositivo actúa como llave de sus lugares privados.
create or replace function public.requesting_participant()
returns uuid
language plpgsql
stable
as $$
declare
  raw text;
begin
  raw := nullif(current_setting('request.headers', true), '')::json ->> 'x-participant-id';
  return raw::uuid;
exception when others then
  return null;
end;
$$;

-- Lugares públicos o privados
alter table public.missions add column if not exists is_public boolean not null default true;

drop policy if exists "missions_select" on public.missions;
create policy "missions_select" on public.missions for select to anon, authenticated
  using (is_public or created_by = public.requesting_participant());

drop policy if exists "missions_insert" on public.missions;
create policy "missions_insert" on public.missions for insert to anon, authenticated
  with check (
    (created_by is null and is_public)                         -- lugares descubiertos automáticamente
    or created_by = public.requesting_participant()             -- lugares recomendados por el jugador
  );

create policy "missions_update_own" on public.missions for update to anon, authenticated
  using (created_by = public.requesting_participant())
  with check (created_by = public.requesting_participant());

create policy "missions_delete_own" on public.missions for delete to anon, authenticated
  using (created_by = public.requesting_participant());

-- Cada visita queda registrada (se pueden repetir); la primera da los puntos (mission_completions).
create table if not exists public.place_visits (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.missions(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  visited_at timestamptz not null default now(),
  distance_m integer
);
create index if not exists place_visits_mission_idx on public.place_visits (mission_id);
create index if not exists place_visits_participant_idx on public.place_visits (participant_id, mission_id, visited_at desc);

alter table public.place_visits enable row level security;
create policy "place_visits_select" on public.place_visits for select to anon, authenticated using (true);
-- sin política de insert: solo vía visit_place()

-- Las completadas anteriores cuentan como una visita
insert into public.place_visits (mission_id, participant_id, visited_at, distance_m)
select c.mission_id, c.participant_id, c.completed_at, c.distance_m
from public.mission_completions c
where not exists (
  select 1 from public.place_visits v where v.mission_id = c.mission_id and v.participant_id = c.participant_id
);

-- Visitas totales y visitantes únicos por lugar
create or replace view public.place_stats
with (security_invoker = true) as
select mission_id, count(*)::int as total_visits, count(distinct participant_id)::int as visitors,
       max(visited_at) as last_visit
from public.place_visits
group by mission_id;
grant select on public.place_stats to anon, authenticated;

-- Registrar una visita validando distancia (100 m + tolerancia GPS) y una pausa de 30 min entre visitas.
create or replace function public.visit_place(
  p_mission_id uuid,
  p_participant_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  radius_m constant double precision := 100;
  max_accuracy_bonus constant double precision := 50;
  cooldown constant interval := interval '30 minutes';
  m public.missions;
  dist double precision;
  last_visit timestamptz;
  first boolean;
  visits int;
begin
  select * into m from public.missions where id = p_mission_id;
  if not found or (not m.is_public and m.created_by is distinct from p_participant_id) then
    raise exception 'El lugar no existe' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.participants where id = p_participant_id) then
    raise exception 'Participante no registrado' using errcode = 'P0002';
  end if;
  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Ubicación no válida' using errcode = '22023';
  end if;

  dist := 2 * 6371000 * asin(sqrt(
            power(sin(radians(m.latitude - p_latitude) / 2), 2)
            + cos(radians(p_latitude)) * cos(radians(m.latitude))
              * power(sin(radians(m.longitude - p_longitude) / 2), 2)));
  if dist > radius_m + least(greatest(coalesce(p_accuracy, 0), 0), max_accuracy_bonus) then
    raise exception 'Estás a % m del lugar. Acércate a menos de % m para registrar tu visita.',
      round(dist), round(radius_m) using errcode = 'P0001', hint = 'too_far';
  end if;

  select max(visited_at) into last_visit from public.place_visits
  where mission_id = p_mission_id and participant_id = p_participant_id;
  if last_visit is not null and last_visit > now() - cooldown then
    raise exception 'Ya registraste tu visita aquí. Podrás volver a registrarla en % min.',
      ceil(extract(epoch from (last_visit + cooldown - now())) / 60)::int
      using errcode = 'P0001', hint = 'cooldown';
  end if;

  insert into public.place_visits (mission_id, participant_id, distance_m)
  values (p_mission_id, p_participant_id, round(dist));

  insert into public.mission_completions (mission_id, participant_id, distance_m)
  values (p_mission_id, p_participant_id, round(dist))
  on conflict (mission_id, participant_id) do nothing;
  first := found;

  select count(*) into visits from public.place_visits
  where mission_id = p_mission_id and participant_id = p_participant_id;

  return json_build_object('first_visit', first, 'visit_count', visits, 'points', case when first then m.points else 0 end);
end;
$$;

revoke all on function public.visit_place(uuid, uuid, double precision, double precision, double precision) from public;
grant execute on function public.visit_place(uuid, uuid, double precision, double precision, double precision) to anon, authenticated;

alter publication supabase_realtime add table public.place_visits;
