-- MicroQuest: esquema inicial
create extension if not exists pgcrypto;

-- Participantes (identidad ligera: uuid guardado en el navegador + nombre visible)
create table if not exists public.participants (
  id uuid primary key,
  display_name text not null check (char_length(display_name) between 2 and 30),
  created_at timestamptz default now()
);

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 80),
  description text,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  points integer default 10 check (points between 1 and 100),
  category text default 'lugar',
  created_by uuid references public.participants(id) on delete set null,
  created_at timestamptz default now()
);

create table if not exists public.mission_completions (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid references public.missions(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  completed_at timestamptz default now(),
  unique (mission_id, participant_id)
);

create index if not exists mission_completions_participant_idx on public.mission_completions(participant_id);
create index if not exists missions_created_by_idx on public.missions(created_by);

-- Clasificación: suma de puntos por participante
create or replace view public.leaderboard
with (security_invoker = true) as
select
  p.id as participant_id,
  p.display_name,
  coalesce(sum(m.points), 0)::int as total_points,
  count(c.id)::int as missions_completed
from public.participants p
left join public.mission_completions c on c.participant_id = p.id
left join public.missions m on m.id = c.mission_id
group by p.id, p.display_name;

-- Seguridad (prototipo público: lectura e inserción anónimas, sin borrado/edición)
alter table public.participants enable row level security;
alter table public.missions enable row level security;
alter table public.mission_completions enable row level security;

create policy "participants_select" on public.participants for select to anon, authenticated using (true);
create policy "participants_insert" on public.participants for insert to anon, authenticated with check (true);
create policy "participants_update" on public.participants for update to anon, authenticated using (true) with check (true);

create policy "missions_select" on public.missions for select to anon, authenticated using (true);
create policy "missions_insert" on public.missions for insert to anon, authenticated with check (true);

create policy "completions_select" on public.mission_completions for select to anon, authenticated using (true);
create policy "completions_insert" on public.mission_completions for insert to anon, authenticated with check (true);

grant select on public.leaderboard to anon, authenticated;

-- Realtime
alter publication supabase_realtime add table public.missions;
alter publication supabase_realtime add table public.mission_completions;
alter publication supabase_realtime add table public.participants;
