-- A person is no longer known by an address alone. Each way of signing in is an identity: the
-- provider (such as 'google') and the provider's own id for the account. A person can have several.
--
-- There is no backfill: a person from before gets their identity at their next sign-in, found by
-- their address. people.email stays what the list of allowed addresses and sharing match on.

create table ekakeibo.identities (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references ekakeibo.people on delete cascade,
  -- No list of providers here: adding one needs no change to this table.
  provider text not null check (provider ~ '^[a-z0-9_-]{1,40}$'),
  -- The provider's own id for the account. For Google that is the claim "sub".
  subject text not null check (length(subject) between 1 and 255),
  -- The address that the provider last reported.
  email text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  unique (provider, subject)
);
create index identities_person on ekakeibo.identities (person_id);

-- No policy and no grant, like the other tables about signing in: nobody but the owner.
alter table ekakeibo.identities enable row level security;

-- Which identity opened the session. Null for sessions from before this migration.
alter table ekakeibo.sessions add column identity_id uuid references ekakeibo.identities on delete cascade;

alter table ekakeibo.sign_in_log add column provider text;

drop function ekakeibo.log_sign_in(text, text, inet, text);
create function ekakeibo.log_sign_in(p_outcome text, p_provider text, p_email text, p_ip inet, p_user_agent text) returns void
language sql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
  insert into ekakeibo.sign_in_log (outcome, provider, email, ip, user_agent)
  values (p_outcome, left(p_provider, 40), left(lower(btrim(p_email)), 254), p_ip, left(p_user_agent, 300))
$$;

-- Starts a session for an account at a provider whose address has been proven to belong to the
-- visitor. Returns false, and starts nothing, if the address is not on the list. A session ends
-- after 12 hours in any case.
drop function ekakeibo.start_session(text, text, bytea, inet, text);
create function ekakeibo.start_session(
  p_provider text, p_subject text, p_email text, p_display_name text, p_token_hash bytea, p_ip inet, p_user_agent text
) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_email text := lower(btrim(p_email));
  v_person uuid;
  v_identity uuid;
begin
  -- Tidying up here needs no scheduled job, which not every host has.
  delete from ekakeibo.sessions where expires_at <= now();
  delete from ekakeibo.rate_limits where window_ends_at <= now() - interval '1 day';
  delete from ekakeibo.sign_in_log where at < now() - interval '180 days';

  -- The lock keeps a removal from the list from missing a session that starts at the same moment.
  perform from ekakeibo.allowed_emails where email = v_email for share;
  if not found then
    perform ekakeibo.log_sign_in('not_listed', p_provider, v_email, p_ip, p_user_agent);
    return false;
  end if;

  update ekakeibo.identities set email = v_email, last_used_at = now()
  where provider = p_provider and subject = p_subject
  returning id, person_id into v_identity, v_person;
  if not found then
    -- A new account at this provider: it belongs to the person with this address, who may be new too.
    insert into ekakeibo.people (email, display_name) values (v_email, left(btrim(p_display_name), 80))
    on conflict (email) do nothing;
    select id into strict v_person from ekakeibo.people where email = v_email;
    insert into ekakeibo.identities (person_id, provider, subject, email)
    values (v_person, p_provider, p_subject, v_email)
    returning id into v_identity;
  end if;

  insert into ekakeibo.sessions (token_hash, person_id, identity_id, expires_at)
  values (p_token_hash, v_person, v_identity, now() + interval '12 hours');
  perform ekakeibo.log_sign_in('signed_in', p_provider, v_email, p_ip, p_user_agent);
  return true;
end
$$;

grant execute on function
  ekakeibo.log_sign_in(text, text, text, inet, text),
  ekakeibo.start_session(text, text, text, text, bytea, inet, text)
to ekakeibo_server;
