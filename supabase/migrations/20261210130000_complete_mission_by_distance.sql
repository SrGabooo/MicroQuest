-- Completar misiones solo estando cerca del lugar.
-- Se quita la inserción directa en mission_completions: ahora solo se completa vía complete_mission(),
-- que valida en el servidor la distancia entre la posición del jugador y la misión.

drop policy if exists "completions_insert" on public.mission_completions;

alter table public.mission_completions
  add column if not exists distance_m integer,
  add column if not exists accuracy_m integer;

create or replace function public.complete_mission(
  p_mission_id uuid,
  p_participant_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision default null
)
returns public.mission_completions
language plpgsql
security definer
set search_path = public
as $$
declare
  radius_m constant double precision := 100;     -- radio permitido alrededor de la misión
  max_accuracy_bonus constant double precision := 50; -- tolerancia por imprecisión del GPS
  m public.missions;
  dist double precision;
  allowed double precision;
  result public.mission_completions;
begin
  select * into m from public.missions where id = p_mission_id;
  if not found then
    raise exception 'La misión no existe' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.participants where id = p_participant_id) then
    raise exception 'Participante no registrado' using errcode = 'P0002';
  end if;

  if p_latitude is null or p_longitude is null
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Ubicación no válida' using errcode = '22023';
  end if;

  -- Haversine en metros
  dist := 2 * 6371000 * asin(sqrt(
            power(sin(radians(m.latitude - p_latitude) / 2), 2)
            + cos(radians(p_latitude)) * cos(radians(m.latitude))
              * power(sin(radians(m.longitude - p_longitude) / 2), 2)));

  allowed := radius_m + least(greatest(coalesce(p_accuracy, 0), 0), max_accuracy_bonus);

  if dist > allowed then
    raise exception 'Estás a % m de la misión. Acércate a menos de % m para completarla.',
      round(dist), round(radius_m)
      using errcode = 'P0001', hint = 'too_far';
  end if;

  insert into public.mission_completions (mission_id, participant_id, distance_m, accuracy_m)
  values (p_mission_id, p_participant_id, round(dist), round(p_accuracy))
  on conflict (mission_id, participant_id) do nothing
  returning * into result;

  if result.id is null then
    select * into result from public.mission_completions
    where mission_id = p_mission_id and participant_id = p_participant_id;
  end if;

  return result;
end;
$$;

revoke all on function public.complete_mission(uuid, uuid, double precision, double precision, double precision) from public;
grant execute on function public.complete_mission(uuid, uuid, double precision, double precision, double precision) to anon, authenticated;
