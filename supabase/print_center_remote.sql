-- =====================================================================================
-- Ervin Central — Print Center from afar Applied 2026-12-22 (run after print_station.sql; safe to re-run).
-- Adds two things for the Windows PC (print-center/), so Matt never has to reinstall it:
--
--   print_settings  one row: everything the admin window can change, except the ChatGPT key (that stays
--                   on the PC). Changed from that window or from the Mac (scripts/printer.mjs set …);
--                   the PC picks up a new `rev` within seconds.
--   app_builds      new versions of the program, in pieces. The PC installs one only if it carries a
--                   signature made with the key in Matt's Mac keychain, so nobody who got into this
--                   database could run their own program on that PC.
-- =====================================================================================

create table if not exists ervin_central.print_settings (
  id boolean primary key default true check (id), data jsonb not null default '{}', rev bigint not null default 0,
  updated_at timestamptz not null default now(), updated_by text
);
insert into ervin_central.print_settings (id) values (true) on conflict do nothing;

create table if not exists ervin_central.app_builds (
  version text primary key check (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'), sha256 text not null, signature text not null,
  chunks int not null, created_at timestamptz not null default now()
);
create table if not exists ervin_central.app_chunks (
  version text not null, n int not null, data bytea not null, primary key (version, n)
);
alter table ervin_central.printers add column if not exists status jsonb;       -- what the PC says about itself
alter table ervin_central.printers add column if not exists status_at timestamptz;

do $$ declare t text; begin
  foreach t in array array['print_settings', 'app_builds', 'app_chunks'] loop
    execute format('alter table ervin_central.%I enable row level security', t);
    execute format('revoke all on ervin_central.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---- Internal: merge a change in; a null takes a setting back to the program's own default ----
create or replace function ervin_central.print_patch(p_patch jsonb, p_under boolean, p_by text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r ervin_central.print_settings;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or length(p_patch::text) > 30000 then raise exception 'bad settings'; end if;
  update ervin_central.print_settings s
     set data = jsonb_strip_nulls(case when p_under then p_patch || s.data else s.data || p_patch end),
         rev = s.rev + 1, updated_at = now(), updated_by = p_by
   where s.id -- Supabase refuses an update with no where
   returning * into r;
  return jsonb_build_object('rev', r.rev, 'data', r.data);
end $$;

-- ---- The PC ----
-- p_under: the PC's own settings go in only where nothing is set yet (its first time here).
create or replace function ervin_central.ec_printer_settings(p_printer text, p_patch jsonb, p_under boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  return ervin_central.print_patch(p_patch, coalesce(p_under, false), 'pc');
end $$;

-- Every few seconds: here's how I am; anything new? Settings come back only when they changed, and a build
-- only when it isn't the one running.
create or replace function ervin_central.ec_printer_sync(p_printer text, p_rev bigint, p_version text, p_status jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s ervin_central.print_settings;
  b ervin_central.app_builds;
begin
  perform ervin_central.require_printer(p_printer);
  if p_status is not null and length(p_status::text) <= 60000 then
    update ervin_central.printers set status = p_status, status_at = now() where key_hash = ervin_central.sha256_hex(p_printer);
  end if;
  select * into s from ervin_central.print_settings;
  select * into b from ervin_central.app_builds order by string_to_array(version, '.')::int[] desc limit 1;
  return jsonb_build_object(
    'settings', case when s.rev is distinct from p_rev then jsonb_build_object('rev', s.rev, 'data', s.data) end,
    'build', case when b.version is not null and b.version is distinct from p_version then to_jsonb(b) - 'created_at' end);
end $$;

create or replace function ervin_central.ec_printer_chunk(p_printer text, p_version text, p_n int) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_printer(p_printer);
  return (select replace(encode(data, 'base64'), E'\n', '') from ervin_central.app_chunks where version = p_version and n = p_n);
end $$;

-- ---- Matt's Mac (scripts/printer.mjs, scripts/print-center-release.mjs) ----
create or replace function ervin_central.ec_printer_set(p_admin text, p_patch jsonb default null, p_draws int default null, p_prints int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  if p_draws not between 0 and 200 or p_prints not between 0 and 500 then raise exception 'bad limits'; end if;
  update ervin_central.print_config set v = p_draws::text where k = 'draws_per_day' and p_draws is not null;
  update ervin_central.print_config set v = p_prints::text where k = 'prints_per_day' and p_prints is not null;
  if p_patch is not null then return ervin_central.print_patch(p_patch, false, 'mac'); end if;
  return (select jsonb_build_object('rev', rev, 'data', data) from ervin_central.print_settings);
end $$;

create or replace function ervin_central.ec_printer_status(p_admin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  return jsonb_build_object(
    'pc', (select jsonb_build_object('name', name, 'version', version, 'lastSeen', last_seen, 'status', status, 'statusAt', status_at) from ervin_central.printers where revoked_at is null limit 1),
    'settings', (select jsonb_build_object('rev', rev, 'data', data, 'at', updated_at, 'by', updated_by) from ervin_central.print_settings),
    'limits', (select jsonb_object_agg(k, v) from ervin_central.print_config),
    'build', (select jsonb_build_object('version', version, 'at', created_at) from ervin_central.app_builds order by string_to_array(version, '.')::int[] desc limit 1));
end $$;

create or replace function ervin_central.ec_app_chunk(p_admin text, p_version text, p_n int, p_data text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  if p_n not between 0 and 99 or length(p_data) > 1500000 or exists (select 1 from ervin_central.app_builds where version = p_version) then raise exception 'bad piece'; end if;
  insert into ervin_central.app_chunks (version, n, data) values (p_version, p_n, decode(p_data, 'base64')) on conflict (version, n) do update set data = excluded.data;
end $$;

-- The last step: only now does the PC see it. Older pieces are cleared out.
create or replace function ervin_central.ec_app_release(p_admin text, p_version text, p_sha256 text, p_signature text, p_chunks int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ervin_central.require_admin(p_admin);
  if p_chunks < 1 or (select count(*) from ervin_central.app_chunks where version = p_version and n < p_chunks) <> p_chunks then raise exception 'pieces are missing'; end if;
  insert into ervin_central.app_builds (version, sha256, signature, chunks) values (p_version, p_sha256, p_signature, p_chunks);
  delete from ervin_central.app_chunks where version <> p_version;
end $$;

do $$ declare f text; begin
  execute 'revoke execute on function ervin_central.print_patch(jsonb, boolean, text) from public, anon, authenticated';
  foreach f in array array['ec_printer_settings(text, jsonb, boolean)', 'ec_printer_sync(text, bigint, text, jsonb)', 'ec_printer_chunk(text, text, int)',
    'ec_printer_set(text, jsonb, int, int)', 'ec_printer_status(text)', 'ec_app_chunk(text, text, int, text)', 'ec_app_release(text, text, text, text, int)'] loop
    execute format('revoke execute on function ervin_central.%s from public', f);
    execute format('grant execute on function ervin_central.%s to anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
