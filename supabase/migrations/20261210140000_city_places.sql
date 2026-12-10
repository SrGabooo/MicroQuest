-- Lugares por ciudad: las misiones guardan su ciudad y foto.
-- Los lugares destacados de cada ciudad se descubren (Wikidata/Wikipedia/Commons) la primera vez
-- que alguien entra desde esa ciudad y se guardan aquí para todos.

alter table public.missions
  add column if not exists city text,
  add column if not exists country text,
  add column if not exists photo_url text,
  add column if not exists source text default 'user',
  add column if not exists external_id text,
  add column if not exists popularity integer default 0,
  add column if not exists wiki_url text;

alter table public.missions drop constraint if exists missions_external_id_key;
alter table public.missions add constraint missions_external_id_key unique (external_id);
create index if not exists missions_city_idx on public.missions (city);

-- La foto y la URL deben ser http(s)
alter table public.missions drop constraint if exists missions_photo_url_check;
alter table public.missions add constraint missions_photo_url_check
  check (photo_url is null or photo_url ~ '^https://');

create table if not exists public.cities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country text not null default '',
  latitude double precision not null,
  longitude double precision not null,
  places_synced_at timestamptz default now(),
  unique (name, country)
);

alter table public.cities enable row level security;
create policy "cities_select" on public.cities for select to anon, authenticated using (true);
create policy "cities_insert" on public.cities for insert to anon, authenticated with check (true);

-- Las misiones de ejemplo de Ciudad de México ya no hacen falta: cada ciudad genera sus propios lugares.
delete from public.missions m
where m.created_by is null and m.external_id is null
  and not exists (select 1 from public.mission_completions c where c.mission_id = m.id);
