-- «Наши места»: история изменений на двоих и корзина (решение владельца 19.12.2026, Q-10).
-- Журнал пишут триггеры в базе; кто — из заголовка x-who (shohruh / shohida), который шлёт сайт.

create table if not exists public.history (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  who       text,
  action    text not null check (action in ('insert', 'update', 'delete', 'restore')),
  entity    text not null check (entity in ('place', 'visit', 'photo', 'rating')),
  entity_id text not null,
  place_id  uuid,
  data      jsonb,          -- строка после (insert/update) или до (delete)
  old       jsonb,          -- для update: строка до
  restored  boolean not null default false
);
create index if not exists history_place_idx on public.history(place_id, at desc);
create index if not exists history_del_idx on public.history(action, at desc) where action = 'delete';

alter table public.history enable row level security;
revoke all on public.history from anon;
grant select on public.history to authenticated;
grant usage, select on sequence public.history_id_seq to authenticated;
drop policy if exists "history: читать вошедшим" on public.history;
create policy "history: читать вошедшим" on public.history for select to authenticated using (true);

create or replace function public.nm_who() returns text language sql stable as $$
  select case lower(coalesce(current_setting('request.headers', true)::json->>'x-who', ''))
    when 'shohruh' then 'Шохрух' when 'shohida' then 'Шохида' else null end
$$;

create or replace function public.nm_log() returns trigger language plpgsql security definer set search_path = public as $$
declare
  ent text := case tg_table_name when 'places' then 'place' when 'visits' then 'visit' when 'photos' then 'photo' else 'rating' end;
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  pid uuid; eid text;
begin
  if tg_op = 'UPDATE' and (r - 'updated_at') = (o - 'updated_at') then return null; end if;
  if ent = 'place' then pid := (r->>'id')::uuid;
  elsif ent in ('visit', 'rating') then pid := (r->>'place_id')::uuid;
  else pid := coalesce((select place_id from visits where id = (r->>'visit_id')::uuid),
                       (select (data->>'place_id')::uuid from history where entity = 'visit' and entity_id = r->>'visit_id' order by id desc limit 1));
  end if;
  eid := case when ent = 'rating' then (r->>'place_id') || ':' || (r->>'who') else r->>'id' end;
  insert into history(who, action, entity, entity_id, place_id, data, old)
  values (nm_who(), lower(tg_op), ent, eid, pid, r, o);
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['places', 'visits', 'photos', 'ratings'] loop
    execute format('drop trigger if exists nm_log on public.%I', t);
    execute format('create trigger nm_log after insert or update or delete on public.%I for each row execute function public.nm_log()', t);
  end loop;
end $$;

-- Корзина: удалённое за 30 дней, что можно вернуть.
create or replace function public.nm_trash() returns table(id bigint, at timestamptz, who text, entity text, place_id uuid, title text, data jsonb)
language sql stable security definer set search_path = public as $$
  select h.id, h.at, h.who, h.entity, h.place_id,
         coalesce(h.data->>'title', (select p.title from places p where p.id = h.place_id),
                  (select x.data->>'title' from history x where x.entity = 'place' and x.entity_id = h.place_id::text order by x.id desc limit 1)),
         h.data
  from history h
  where h.action = 'delete' and not h.restored and h.at > now() - interval '30 days'
    and (h.entity = 'place'
      or (h.entity = 'visit' and exists (select 1 from places p where p.id = h.place_id))
      or (h.entity = 'photo' and exists (select 1 from visits v where v.id = (h.data->>'visit_id')::uuid)))
  order by h.at desc
$$;

-- Вернуть из корзины: место — вместе с визитами, фото и сердечками, удалёнными тогда же.
create or replace function public.nm_restore(hid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare h history; v record; vids uuid[];
begin
  if auth.role() <> 'authenticated' then raise exception 'нет доступа'; end if;
  select * into h from history where id = hid and action = 'delete' and not restored;
  if not found then raise exception 'Уже возвращено или нет в корзине'; end if;
  if h.entity = 'place' then
    insert into places select * from jsonb_populate_record(null::places, h.data);
    select array_agg((data->>'id')::uuid) into vids from history
      where entity = 'visit' and action = 'delete' and not restored and place_id = (h.data->>'id')::uuid and at between h.at - interval '1 minute' and h.at + interval '1 minute';
    insert into visits select (jsonb_populate_record(null::visits, data)).* from history
      where entity = 'visit' and action = 'delete' and not restored and (data->>'id')::uuid = any(coalesce(vids, '{}'));
    insert into photos select (jsonb_populate_record(null::photos, data)).* from history
      where entity = 'photo' and action = 'delete' and not restored and (data->>'visit_id')::uuid = any(coalesce(vids, '{}')) and at between h.at - interval '1 minute' and h.at + interval '1 minute';
    insert into ratings select (jsonb_populate_record(null::ratings, data)).* from history
      where entity = 'rating' and action = 'delete' and not restored and place_id = (h.data->>'id')::uuid and at between h.at - interval '1 minute' and h.at + interval '1 minute'
      on conflict do nothing;
    update history set restored = true where action = 'delete' and not restored and at between h.at - interval '1 minute' and h.at + interval '1 minute'
      and (id = hid or (entity in ('visit', 'rating') and place_id = (h.data->>'id')::uuid) or (entity = 'photo' and (data->>'visit_id')::uuid = any(coalesce(vids, '{}'))));
  elsif h.entity = 'visit' then
    insert into visits select * from jsonb_populate_record(null::visits, h.data);
    insert into photos select (jsonb_populate_record(null::photos, data)).* from history
      where entity = 'photo' and action = 'delete' and not restored and data->>'visit_id' = h.entity_id and at between h.at - interval '1 minute' and h.at + interval '1 minute';
    update history set restored = true where action = 'delete' and not restored and (id = hid
      or (entity = 'photo' and data->>'visit_id' = h.entity_id and at between h.at - interval '1 minute' and h.at + interval '1 minute'));
  elsif h.entity = 'photo' then
    insert into photos select * from jsonb_populate_record(null::photos, h.data);
    update history set restored = true where id = hid;
  end if;
  -- пометить сами вставки как возврат
  update history set action = 'restore' where id in (select id from history where action = 'insert' and at >= now() - interval '2 seconds' and who is not distinct from nm_who());
end $$;

revoke all on function public.nm_trash(), public.nm_restore(bigint) from public, anon;
grant execute on function public.nm_trash(), public.nm_restore(bigint) to authenticated;
