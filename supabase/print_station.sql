-- =====================================================================================
-- Ervin Central — Print Station. Applied 2026-12-22 (run after ervin_central.sql).
-- Safe to re-run. Same rules as the rest of the schema: no table grants, phones call ec_* with their
-- device key, every function is security definer with an empty search_path.
--
-- Nobody is asked who they are, and the daily limits are for the whole family.
--
--   drawings    one row per AI drawing: idea → Print Center on the Windows PC has ChatGPT draw it → image
--   print_jobs  finished letter-size PNGs waiting for the printer PC
--   printers    the PC's own key. It opens ONLY Print Station's tables, never the family's data.
--
-- Print Center (print-center/) sets itself up with Dad's or Mom's code (ec_printer_enroll). The ChatGPT
-- key never comes here: it stays on that PC, encrypted for its Windows user.
-- =====================================================================================

create table if not exists ervin_central.print_config (k text primary key, v text not null);
insert into ervin_central.print_config (k, v) values
  ('draws_per_day', '20'), ('prints_per_day', '30')   -- for everyone together
  on conflict (k) do nothing;

create table if not exists ervin_central.drawings (
  id         text primary key,              -- minted on the phone, so a retry never pays twice
  idea       text not null,                 -- what was typed
  prompt     text,                          -- what was sent to the image model
  style      text not null check (style in ('page', 'color', 'dots')),
  detail     text not null check (detail in ('simple', 'detailed')),
  shape      text not null default 'tall' check (shape in ('tall', 'wide')),
  status     text not null default 'drawing' check (status in ('drawing', 'ready', 'no', 'failed')),
  note       text,                          -- a kid-friendly reason when the answer is no
  image      bytea,                         -- cleared after 30 days
  created_at timestamptz not null default now(),
  started_at timestamptz                    -- when the PC took it; empty = still waiting
);
-- 2026-12-22: full-color pictures, and wide ones (story paper). For a table made before that:
alter table ervin_central.drawings add column if not exists shape text not null default 'tall' check (shape in ('tall', 'wide'));
alter table ervin_central.drawings drop constraint if exists drawings_style_check;
alter table ervin_central.drawings add constraint drawings_style_check check (style in ('page', 'color', 'dots'));
-- 2026-12-22: whose device asked (their home-screen link; js/data.js me()). Nobody is asked, and the PC never gets it with a drawing.
alter table ervin_central.drawings add column if not exists who text;
-- 2026-12-23: four levels, words written into the picture, changing a picture, and answers that are
-- words instead of a picture (a word list, a silly story, fortunes).
alter table ervin_central.drawings add column if not exists words text;
alter table ervin_central.drawings add column if not exists from_id text;   -- the drawing this one changes
alter table ervin_central.drawings add column if not exists answer jsonb;   -- { title, items, body } for the word styles
alter table ervin_central.drawings drop constraint if exists drawings_style_check;
alter table ervin_central.drawings add constraint drawings_style_check check (style in ('page', 'color', 'dots', 'words', 'story', 'fortunes'));
alter table ervin_central.drawings drop constraint if exists drawings_detail_check;
alter table ervin_central.drawings add constraint drawings_detail_check check (detail in ('easy', 'medium', 'hard', 'expert', 'simple', 'detailed'));
alter table ervin_central.drawings drop constraint if exists drawings_shape_check;
alter table ervin_central.drawings add constraint drawings_shape_check check (shape in ('tall', 'wide', 'card', 'cover', 'strip', 'banner', 'comic'));
create table if not exists ervin_central.print_jobs (
  id         text primary key,
  title      text not null,
  png        bytea,                         -- cleared once it's printed
  status     text not null default 'waiting' check (status in ('waiting', 'printing', 'printed', 'failed')),
  error      text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  done_at    timestamptz
);
alter table ervin_central.print_jobs add column if not exists who text;
create index if not exists print_jobs_waiting on ervin_central.print_jobs (created_at) where status = 'waiting';
create table if not exists ervin_central.printers (
  key_hash text primary key, name text, created_at timestamptz not null default now(), last_seen timestamptz, revoked_at timestamptz,
  can_draw boolean not null default false, can_print boolean not null default false, version text   -- as of last_seen
);

do $$ declare t text; begin
  foreach t in array array['print_config', 'drawings', 'print_jobs', 'printers'] loop
    execute format('alter table ervin_central.%I enable row level security', t);
    execute format('revoke all on ervin_central.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---- Internal ----
create or replace function ervin_central.print_setting(p_k text) returns text
language sql stable security definer set search_path = '' as $$ select v from ervin_central.print_config where k = p_k $$;

create or replace function ervin_central.today_start() returns timestamptz
language sql stable set search_path = '' as $$ select date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago' $$;

create or replace function ervin_central.require_printer(p_printer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update ervin_central.printers set last_seen = now()
   where key_hash = ervin_central.sha256_hex(p_printer) and revoked_at is null;
  if p_printer is null or not found then raise exception 'Not a printer' using errcode = '28000'; end if;
end $$;

-- ---- Drawings (phones) ----
drop function if exists ervin_central.ec_draw(text, text, text, text, text); -- before shape
drop function if exists ervin_central.ec_draw(text, text, text, text, text, text); -- before who
drop function if exists ervin_central.ec_draw(text, text, text, text, text, text, text); -- before words and changes
create or replace function ervin_central.ec_draw(p_key text, p_id text, p_idea text, p_style text default 'page', p_detail text default 'simple', p_shape text default 'tall', p_who text default null,
  p_words text default null, p_from text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pc   ervin_central.printers;
  was  ervin_central.drawings;
  txt  boolean := coalesce(p_style, '') in ('words', 'story', 'fortunes');
  idea text := left(btrim(regexp_replace(coalesce(p_idea, ''), '\s+', ' ', 'g')), 300);
begin
  perform ervin_central.require_key(p_key);
  if length(coalesce(p_id, '')) not between 8 and 40 or length(idea) < 3 then raise exception 'bad drawing'; end if;
  select * into pc from ervin_central.printers where revoked_at is null order by created_at desc limit 1;
  if pc.key_hash is null then return jsonb_build_object('ok', false, 'error', 'not-ready'); end if;
  if coalesce(pc.last_seen, '-infinity') < now() - interval '2 minutes' then return jsonb_build_object('ok', false, 'error', 'asleep'); end if;
  if not pc.can_draw then return jsonb_build_object('ok', false, 'error', 'draw-paused'); end if;
  perform pg_advisory_xact_lock(hashtext('ervin_central.ec_draw'));   -- two taps can't both slip under the limit
  if exists (select 1 from ervin_central.drawings where id = p_id) then return jsonb_build_object('ok', true); end if;
  if p_from is not null then   -- a change keeps the kind, level and shape of the picture it changes
    select * into was from ervin_central.drawings where id = p_from and status = 'ready' and image is not null;
    if was.id is null then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  end if;
  -- A drawing that failed didn't give anyone a picture, so it doesn't count. Word lists and stories cost next
  -- to nothing, so they have their own, bigger limit.
  if (select count(*) from ervin_central.drawings d where d.created_at >= ervin_central.today_start() and d.status <> 'failed'
        and (d.style in ('words', 'story', 'fortunes')) = txt)
     >= (case when txt then 60 else ervin_central.print_setting('draws_per_day')::int end) then
    return jsonb_build_object('ok', false, 'error', 'draw-limit');
  end if;
  insert into ervin_central.drawings (id, idea, style, detail, shape, who, words, from_id)
  values (p_id, idea, coalesce(was.style, p_style), coalesce(was.detail, p_detail), coalesce(was.shape, p_shape), left(nullif(p_who, ''), 20),
    case when was.id is null then left(nullif(btrim(regexp_replace(coalesce(p_words, ''), '\s+', ' ', 'g')), ''), 60) else was.words end, was.id);
  update ervin_central.drawings set image = null where image is not null and created_at < now() - interval '30 days';
  return jsonb_build_object('ok', true);
end $$;

create or replace function ervin_central.ec_drawing(p_key text, p_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ervin_central.require_key(p_key);
  return (select jsonb_build_object(
      'status', case when d.status = 'drawing' and d.created_at < now() - interval '6 minutes' then 'failed' else d.status end,
      'note', d.note, 'image', replace(encode(d.image, 'base64'), E'\n', ''), 'answer', d.answer)
    from ervin_central.drawings d where d.id = p_id);
end $$;

-- ---- Print queue (phones) ----
drop function if exists ervin_central.ec_print_add(text, text, text, text); -- before who
create or replace function ervin_central.ec_print_add(p_key text, p_id text, p_title text, p_png text, p_who text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare png bytea;
begin
  perform ervin_central.require_key(p_key);
  if length(coalesce(p_id, '')) not between 8 and 40 or length(coalesce(p_png, '')) > 8000000 then raise exception 'bad page'; end if;
  png := decode(p_png, 'base64');
  if png is null or substring(png from 1 for 8) <> '\x89504e470d0a1a0a'::bytea then raise exception 'not a PNG'; end if;
  perform pg_advisory_xact_lock(hashtext('ervin_central.ec_print_add'));
  if exists (select 1 from ervin_central.print_jobs where id = p_id) then return jsonb_build_object('ok', true); end if;
  if (select count(*) from ervin_central.print_jobs j where j.created_at >= ervin_central.today_start() and j.status <> 'failed')
     >= ervin_central.print_setting('prints_per_day')::int then
    return jsonb_build_object('ok', false, 'error', 'print-limit');
  end if;
  insert into ervin_central.print_jobs (id, title, png, who) values (p_id, left(coalesce(nullif(p_title, ''), 'Page'), 80), png, left(nullif(p_who, ''), 20));
  return jsonb_build_object('ok', true);
end $$;

create or replace function ervin_central.ec_print_queue(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ervin_central.require_key(p_key);
  return jsonb_build_object(
    'online', exists (select 1 from ervin_central.printers p where p.revoked_at is null and p.can_print and p.last_seen > now() - interval '2 minutes'),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'status', j.status, 'at', j.created_at) order by j.created_at desc), '[]')
      from (select * from ervin_central.print_jobs where created_at > now() - interval '1 day' or status = 'waiting' order by created_at desc limit 6) j));
end $$;

-- Parent management → Who printed what.
create or replace function ervin_central.ec_print_history(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ervin_central.require_key(p_key);
  return jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('title', j.title, 'status', j.status, 'who', j.who, 'at', j.created_at)), '[]')
      from (select * from ervin_central.print_jobs order by created_at desc limit 60) j),
    'drawings', (select coalesce(jsonb_agg(jsonb_build_object('idea', case when d.from_id is null then d.idea else 'Change: ' || d.idea end, 'status', d.status, 'who', d.who, 'at', d.created_at)), '[]')
      from (select * from ervin_central.drawings order by created_at desc limit 60) d));
end $$;

-- ---- Print Center, the Windows PC ----
-- Set up with Dad's or Mom's code (the kids' code doesn't count), with ec_enroll's limits on wrong tries.
-- One PC at a time: a new one turns the old one off. Both parents hear about it.
create or replace function ervin_central.ec_printer_enroll(p_device text, p_pin text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pc jsonb := (select data->'passcodes' from ervin_central.config where name = 'family');
  h  text;
  ok boolean := false;
  k  text;
begin
  if (select count(*) from ervin_central.unlock_attempts a where not a.ok and a.device = left(p_device, 40) and a.at > now() - interval '15 minutes') >= 5
     or (select count(*) from ervin_central.unlock_attempts a where not a.ok and a.at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'wait');
  end if;
  if coalesce(p_pin, '') ~ '^[0-9]{4}$' then
    h := ervin_central.sha256_hex('ervin-central:' || p_pin);
    ok := coalesce(h = pc->>'dad' or h = pc->>'mom', false);
  end if;
  insert into ervin_central.unlock_attempts (device, ok) values (left(coalesce(p_device, ''), 40), ok);
  if not ok then return jsonb_build_object('ok', false, 'error', 'wrong'); end if;
  k := encode(extensions.gen_random_bytes(32), 'hex');
  update ervin_central.printers set revoked_at = now() where revoked_at is null;
  insert into ervin_central.printers (key_hash, name) values (ervin_central.sha256_hex(k), left(coalesce(nullif(p_name, ''), 'Printer PC'), 40));
  begin
    perform ervin_central.push_send(
      (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]') from ervin_central.push_subs s),
      jsonb_build_object('title', 'New printer PC on Ervin Central',
        'body', left(coalesce(nullif(p_name, ''), 'A PC'), 40) || ' now runs Print Station. Not you? Tell Matt.',
        'tag', 'printer-' || left(k, 8), 'url', './#/admin'));
  exception when others then raise warning 'ec_printer_enroll push: %', sqlerrm;
  end;
  return jsonb_build_object('ok', true, 'key', k);
end $$;

-- The PC checks in every few seconds with what it can do right now, and gets at most one drawing to make
-- and one page to print. Both are marked taken, so nothing is handed out twice. A page that was handed out
-- but never reported back is marked failed rather than printed again (no surprise second copies).
create or replace function ervin_central.ec_printer_next(p_printer text, p_can_draw boolean default false, p_can_print boolean default false,
  p_want_draw boolean default false, p_want_page boolean default false, p_version text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d ervin_central.drawings;
  was ervin_central.drawings;   -- the picture being changed
  j ervin_central.print_jobs;
begin
  perform ervin_central.require_printer(p_printer);
  update ervin_central.printers set can_draw = coalesce(p_can_draw, false), can_print = coalesce(p_can_print, false), version = left(p_version, 20)
   where key_hash = ervin_central.sha256_hex(p_printer);
  update ervin_central.drawings set status = 'failed' where status = 'drawing' and created_at < now() - interval '6 minutes';
  update ervin_central.print_jobs set status = 'failed', error = 'The printer PC never reported back', png = null, done_at = now()
   where status = 'printing' and started_at < now() - interval '10 minutes';
  if p_can_draw and p_want_draw then
    -- Older than 3 minutes: whoever asked has given up by the time it's drawn, so don't pay for it.
    update ervin_central.drawings set started_at = now()
     where id = (select id from ervin_central.drawings where status = 'drawing' and started_at is null and created_at > now() - interval '3 minutes'
                 order by created_at limit 1 for update skip locked)
     returning * into d;
    if d.from_id is not null then select * into was from ervin_central.drawings where id = d.from_id; end if;
  end if;
  if p_can_print and p_want_page then
    update ervin_central.print_jobs set status = 'printing', started_at = now()
     where id = (select id from ervin_central.print_jobs where status = 'waiting' order by created_at limit 1 for update skip locked)
     returning * into j;
  end if;
  return jsonb_build_object(
    'draw', case when d.id is not null then jsonb_build_object('id', d.id, 'idea', d.idea, 'style', d.style, 'detail', d.detail, 'shape', d.shape,
      'words', coalesce(d.words, ''), 'was', coalesce(was.idea, ''), 'image', coalesce(replace(encode(was.image, 'base64'), E'\n', ''), '')) end,
    'page', case when j.id is not null then jsonb_build_object('id', j.id, 'title', j.title, 'png', replace(encode(j.png, 'base64'), E'\n', '')) end);
end $$;

create or replace function ervin_central.ec_printer_done(p_printer text, p_id text, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  update ervin_central.print_jobs set status = case when p_ok then 'printed' else 'failed' end, error = left(p_error, 300), png = null, done_at = now()
   where id = p_id and status = 'printing';
end $$;

-- Only a drawing this PC took and that is still being drawn can be filled in.
drop function if exists ervin_central.ec_printer_drawn(text, text, text, text, text, text); -- before answers
create or replace function ervin_central.ec_printer_drawn(p_printer text, p_id text, p_status text, p_image text default null, p_prompt text default null, p_note text default null, p_answer jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare img bytea := decode(p_image, 'base64');
begin
  perform ervin_central.require_printer(p_printer);
  if p_status not in ('ready', 'no', 'failed') or length(coalesce(p_image, '')) > 12000000
     or length(coalesce(p_answer::text, '')) > 8000
     or (p_status = 'ready' and p_answer is null and (img is null or substring(img from 1 for 8) <> '\x89504e470d0a1a0a'::bytea)) then
    raise exception 'bad drawing';
  end if;
  update ervin_central.drawings set status = p_status, image = img, prompt = left(p_prompt, 2000), note = left(p_note, 200), answer = p_answer
   where id = p_id and status = 'drawing' and started_at is not null;
end $$;

-- What the admin window shows and changes.
create or replace function ervin_central.ec_printer_admin(p_printer text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  return jsonb_build_object(
    'limits', jsonb_build_object('draws', ervin_central.print_setting('draws_per_day')::int, 'prints', ervin_central.print_setting('prints_per_day')::int),
    'today', jsonb_build_object(
      'draws', (select count(*) from ervin_central.drawings d where d.created_at >= ervin_central.today_start() and d.status <> 'failed'
        and d.style not in ('words', 'story', 'fortunes')),
      'prints', (select count(*) from ervin_central.print_jobs j where j.created_at >= ervin_central.today_start() and j.status <> 'failed')),
    'drawings', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'idea', case when d.from_id is null then d.idea else 'Change: ' || d.idea end, 'style', d.style, 'status', d.status, 'note', d.note,
        'hasImage', d.image is not null, 'who', d.who, 'at', d.created_at) order by d.created_at desc), '[]')
      from (select * from ervin_central.drawings order by created_at desc limit 40) d),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'status', j.status, 'error', j.error, 'who', j.who, 'at', j.created_at) order by j.created_at desc), '[]')
      from (select * from ervin_central.print_jobs order by (status = 'waiting') desc, created_at desc limit 40) j));
end $$;

create or replace function ervin_central.ec_printer_image(p_printer text, p_id text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  return (select replace(encode(image, 'base64'), E'\n', '') from ervin_central.drawings where id = p_id);
end $$;

create or replace function ervin_central.ec_printer_limits(p_printer text, p_draws int, p_prints int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  if p_draws is null or p_prints is null or p_draws not between 0 and 200 or p_prints not between 0 and 500 then raise exception 'bad limits'; end if;
  update ervin_central.print_config set v = p_draws::text where k = 'draws_per_day';
  update ervin_central.print_config set v = p_prints::text where k = 'prints_per_day';
end $$;

-- Take a page that hasn't printed yet out of the line.
create or replace function ervin_central.ec_printer_cancel(p_printer text, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  update ervin_central.print_jobs set status = 'failed', error = 'Canceled', png = null, done_at = now() where id = p_id and status = 'waiting';
end $$;

-- Disconnect: the PC turns its own key off.
create or replace function ervin_central.ec_printer_leave(p_printer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  update ervin_central.printers set revoked_at = now() where key_hash = ervin_central.sha256_hex(p_printer);
end $$;

-- ---- Admin (scripts/printer.mjs) ----
-- Lost or stolen PC: turn it off from the Mac.
create or replace function ervin_central.ec_printer_off(p_admin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  update ervin_central.printers set revoked_at = now() where revoked_at is null;
end $$;

create or replace function ervin_central.ec_print_log(p_admin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  return jsonb_build_object(
    'printer', (select jsonb_build_object('name', name, 'lastSeen', last_seen) from ervin_central.printers where revoked_at is null limit 1),
    'drawings', (select coalesce(jsonb_agg(to_jsonb(d) - 'image' order by d.created_at desc), '[]') from (select * from ervin_central.drawings order by created_at desc limit 25) d),
    'jobs', (select coalesce(jsonb_agg(to_jsonb(j) - 'png' order by j.created_at desc), '[]') from (select * from ervin_central.print_jobs order by created_at desc limit 25) j));
end $$;

do $$ declare f text; begin
  foreach f in array array['print_setting(text)', 'today_start()', 'require_printer(text)'] loop
    execute format('revoke execute on function ervin_central.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['ec_draw(text, text, text, text, text, text, text, text, text)', 'ec_drawing(text, text)',
    'ec_print_add(text, text, text, text, text)', 'ec_print_queue(text)', 'ec_print_history(text)', 'ec_printer_enroll(text, text, text)',
    'ec_printer_next(text, boolean, boolean, boolean, boolean, text)', 'ec_printer_done(text, text, boolean, text)',
    'ec_printer_drawn(text, text, text, text, text, text, jsonb)', 'ec_printer_admin(text)', 'ec_printer_image(text, text)',
    'ec_printer_limits(text, int, int)', 'ec_printer_cancel(text, text)', 'ec_printer_leave(text)',
    'ec_printer_off(text)', 'ec_print_log(text)'] loop
    execute format('revoke execute on function ervin_central.%s from public', f);
    execute format('grant execute on function ervin_central.%s to anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
