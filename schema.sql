-- «Наши места»: схема Supabase. Выполнить в SQL Editor один раз.
-- Доступ только у вошедших (authenticated); анонимам не видно ничего.

create extension if not exists pgcrypto;

create table if not exists public.places (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('were', 'want')),
  title       text not null check (char_length(title) between 1 and 80),
  emoji       text not null default '✨',
  special     boolean not null default false,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  created_by  text not null check (created_by in ('Шохрух', 'Шохида')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.visits (
  id          uuid primary key default gen_random_uuid(),
  place_id    uuid not null references public.places(id) on delete cascade,
  visited_on  date not null default current_date,
  note        text not null default '',
  album_url   text not null default '' check (album_url = '' or album_url ~* '^https://'),
  created_by  text not null check (created_by in ('Шохрух', 'Шохида')),
  created_at  timestamptz not null default now()
);
create index if not exists visits_place_idx on public.visits(place_id, visited_on desc);

create table if not exists public.photos (
  id        uuid primary key default gen_random_uuid(),
  visit_id  uuid not null references public.visits(id) on delete cascade,
  path      text not null,            -- путь в бакете photos: <visit_id>/<uuid>.jpg
  position  smallint not null default 0 check (position between 0 and 4)
);
create index if not exists photos_visit_idx on public.photos(visit_id, position);

create table if not exists public.ratings (
  place_id  uuid not null references public.places(id) on delete cascade,
  who       text not null check (who in ('Шохрух', 'Шохида')),
  hearts    smallint not null check (hearts between 1 and 5),
  primary key (place_id, who)
);

-- RLS: всё только для authenticated
alter table public.places  enable row level security;
alter table public.visits  enable row level security;
alter table public.photos  enable row level security;
alter table public.ratings enable row level security;

revoke all on public.places, public.visits, public.photos, public.ratings from anon;

do $$
declare t text;
begin
  foreach t in array array['places', 'visits', 'photos', 'ratings'] loop
    execute format('drop policy if exists "%1$s: только свои" on public.%1$I', t);
    execute format(
      'create policy "%1$s: только свои" on public.%1$I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Хранилище фото: приватный бакет, ссылки только подписанные (createSignedUrl)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 524288, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 524288, allowed_mime_types = array['image/jpeg'];

drop policy if exists "photos: читать вошедшим"   on storage.objects;
drop policy if exists "photos: класть вошедшим"   on storage.objects;
drop policy if exists "photos: удалять вошедшим"  on storage.objects;

create policy "photos: читать вошедшим"  on storage.objects for select to authenticated using (bucket_id = 'photos');
create policy "photos: класть вошедшим"  on storage.objects for insert to authenticated with check (bucket_id = 'photos');
create policy "photos: удалять вошедшим" on storage.objects for delete to authenticated using (bucket_id = 'photos');
