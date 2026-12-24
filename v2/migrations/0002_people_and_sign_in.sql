-- Who may sign in, who they are, and their sessions.
--
-- The server connects with a login role that is a member of ekakeibo_server. That role owns nothing,
-- and gets only what is granted here. It cannot read the tables about signing in at all: it can
-- only call the functions below, which run with the rights of the owner of the tables.

-- Roles belong to the whole PostgreSQL server, so another database may have created it already.
do $$
begin
  create role ekakeibo_server nologin;
exception
  when duplicate_object or unique_violation then null;
end
$$;
grant usage on schema ekakeibo to ekakeibo_server;

-- New functions can otherwise be called by everybody.
alter default privileges revoke execute on functions from public;

-- The list of addresses that may sign in. Changed only with "pnpm people", never by the server.
create table ekakeibo.allowed_emails (
  email text primary key check (email = lower(btrim(email)) and length(email) between 3 and 254),
  added_at timestamptz not null default now()
);

create table ekakeibo.people (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and length(email) between 3 and 254),
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  created_at timestamptz not null default now()
);

create table ekakeibo.sessions (
  -- Only the hash: whoever reads this table cannot use a session.
  token_hash bytea primary key,
  person_id uuid not null references ekakeibo.people on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_person on ekakeibo.sessions (person_id);
create index sessions_expiry on ekakeibo.sessions (expires_at);

create table ekakeibo.sign_in_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  outcome text not null check (outcome in ('signed_in', 'not_listed', 'refused', 'rate_limited')),
  email text,
  ip inet,
  user_agent text
);
create index sign_in_log_at on ekakeibo.sign_in_log (at);

create table ekakeibo.rate_limits (
  key text primary key,
  window_ends_at timestamptz not null,
  hits integer not null
);
create index rate_limits_window on ekakeibo.rate_limits (window_ends_at);

-- No policy at all: with row level security on, that means nobody but the owner.
alter table ekakeibo.allowed_emails enable row level security;
alter table ekakeibo.people enable row level security;
alter table ekakeibo.sessions enable row level security;
alter table ekakeibo.sign_in_log enable row level security;
alter table ekakeibo.rate_limits enable row level security;

-- The session setting that all rules depend on. Empty means signed out, and then nothing matches.
create function ekakeibo.current_person() returns uuid
language sql stable
set search_path = pg_catalog, pg_temp
as $$ select nullif(current_setting('ekakeibo.person_id', true), '')::uuid $$;

-- Counts one hit. Returns how many there are in the current window, this one included.
create function ekakeibo.count_hit(p_key text, p_window interval) returns integer
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  insert into ekakeibo.rate_limits as r (key, window_ends_at, hits)
  values (p_key, now() + p_window, 1)
  on conflict (key) do update set
    hits = case when r.window_ends_at <= now() then 1 else least(r.hits, 1000000) + 1 end,
    window_ends_at = case when r.window_ends_at <= now() then now() + p_window else r.window_ends_at end
  returning hits
$$;

create function ekakeibo.log_sign_in(p_outcome text, p_email text, p_ip inet, p_user_agent text) returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  insert into ekakeibo.sign_in_log (outcome, email, ip, user_agent)
  values (p_outcome, left(lower(btrim(p_email)), 254), p_ip, left(p_user_agent, 300))
$$;

-- Starts a session for an address that has been proven to belong to the visitor. Returns false, and
-- starts nothing, if the address is not on the list. A session ends after 12 hours in any case.
create function ekakeibo.start_session(
  p_email text, p_display_name text, p_token_hash bytea, p_ip inet, p_user_agent text
) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_email text := lower(btrim(p_email));
  v_person uuid;
begin
  -- Tidying up here needs no scheduled job, which not every host has.
  delete from ekakeibo.sessions where expires_at <= now();
  delete from ekakeibo.rate_limits where window_ends_at <= now() - interval '1 day';
  delete from ekakeibo.sign_in_log where at < now() - interval '180 days';

  -- The lock keeps a removal from the list from missing a session that starts at the same moment.
  perform from ekakeibo.allowed_emails where email = v_email for share;
  if not found then
    perform ekakeibo.log_sign_in('not_listed', v_email, p_ip, p_user_agent);
    return false;
  end if;

  insert into ekakeibo.people (email, display_name) values (v_email, left(btrim(p_display_name), 80))
  on conflict (email) do nothing;
  select id into strict v_person from ekakeibo.people where email = v_email;
  insert into ekakeibo.sessions (token_hash, person_id, expires_at)
  values (p_token_hash, v_person, now() + interval '12 hours');
  perform ekakeibo.log_sign_in('signed_in', v_email, p_ip, p_user_agent);
  return true;
end
$$;

-- Turns a session into the person for the rest of this transaction, or into nobody. A session also
-- ends after 2 hours without use, and at once when the address is taken off the list.
create function ekakeibo.open_session(p_token_hash bytea) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_person uuid;
  v_last_used timestamptz;
begin
  select s.person_id, s.last_used_at into v_person, v_last_used
  from ekakeibo.sessions s
  join ekakeibo.people p on p.id = s.person_id
  join ekakeibo.allowed_emails a on a.email = p.email
  where s.token_hash = p_token_hash
    and s.expires_at > now()
    and s.last_used_at > now() - interval '2 hours';
  perform set_config('ekakeibo.person_id', coalesce(v_person::text, ''), true);
  -- Not at every request, so that requests at the same time do not wait for each other.
  if v_last_used < now() - interval '1 minute' then
    update ekakeibo.sessions set last_used_at = now() where token_hash = p_token_hash;
  end if;
  return v_person;
end
$$;

create function ekakeibo.end_session(p_token_hash bytea) returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$ delete from ekakeibo.sessions where token_hash = p_token_hash $$;

create function ekakeibo.end_my_sessions() returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$ delete from ekakeibo.sessions where person_id = ekakeibo.current_person() $$;

grant execute on function
  ekakeibo.current_person(),
  ekakeibo.count_hit(text, interval),
  ekakeibo.log_sign_in(text, text, inet, text),
  ekakeibo.start_session(text, text, bytea, inet, text),
  ekakeibo.open_session(bytea),
  ekakeibo.end_session(bytea),
  ekakeibo.end_my_sessions()
to ekakeibo_server;
