-- Loading the file with all books of one person into a blank system (server/whole-import.ts).
--
-- Rows keep the ids and the moments they have in the file, which the server could not write so far.
-- Row level security stays as it is: every row still has to belong to the person of the session.
-- What the rules do not let that person do at all (a group with a given id, another person in it, a
-- person who has not signed in yet, the past of the budgets) is done by the functions below, which
-- run as the owner of the tables and check the person themselves.

grant insert (id, created_at) on
  ekakeibo.accounts, ekakeibo.categories, ekakeibo.budgets, ekakeibo.projects, ekakeibo.project_entries,
  ekakeibo.loose_entries, ekakeibo.category_rules
to ekakeibo_server;
grant insert (created_at, transfer_id) on ekakeibo.transactions to ekakeibo_server;
grant insert (created_at) on ekakeibo.imports, ekakeibo.dismissed_suggestions to ekakeibo_server;
grant insert (id, created_at, expires_at) on ekakeibo.invitations to ekakeibo_server;
grant insert (shared_at) on ekakeibo.account_shares to ekakeibo_server;

-- Which of these addresses belong to somebody who is on this system already. The rules show a person
-- only to those in a group with them, and before an import nobody is.
create function ekakeibo.known_addresses(p_emails text[]) returns setof text
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select p.email from ekakeibo.people p
  where ekakeibo.current_person() is not null and p.email = any (p_emails)
$$;

-- The group of a file, with the id it has there, and the person of this session in it. If the group
-- is there already, because another member imported their file first, it is used as it is: but only
-- by somebody who was placed in it.
create function ekakeibo.import_group(
  p_id uuid, p_name text, p_created_at timestamptz, p_role text, p_joined_at timestamptz
) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_me uuid := ekakeibo.current_person();
begin
  if v_me is null then
    raise exception 'signed out' using errcode = 'insufficient_privilege';
  end if;
  insert into ekakeibo.groups (id, name, created_at) values (p_id, btrim(p_name), p_created_at)
  on conflict (id) do nothing;
  if found then
    insert into ekakeibo.group_members (group_id, person_id, role, joined_at)
    values (p_id, v_me, p_role, p_joined_at);
  elsif not exists (select from ekakeibo.group_members where group_id = p_id and person_id = v_me) then
    raise exception 'A group of this file is on this system already, and you are not in it.'
      using errcode = 'insufficient_privilege';
  end if;
end
$$;

-- Places the person with this address into a group that the person of this session is in, and
-- returns who that is. Somebody who has not signed in here yet gets their row now, with the name from
-- the file; start_session() (0002) takes over the row with the same address when they first sign in,
-- so they are the same person then. May they sign in at all: that is still only allowed_emails.
create function ekakeibo.import_group_member(
  p_group uuid, p_email text, p_display_name text, p_role text, p_joined_at timestamptz
) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_me uuid := ekakeibo.current_person();
  v_email text := lower(btrim(p_email));
  v_person uuid;
begin
  if v_me is null
    or not exists (select from ekakeibo.group_members where group_id = p_group and person_id = v_me)
  then
    raise exception 'not a group of this person' using errcode = 'insufficient_privilege';
  end if;
  insert into ekakeibo.people (email, display_name) values (v_email, left(btrim(p_display_name), 80))
  on conflict (email) do nothing;
  select id into strict v_person from ekakeibo.people where email = v_email;
  insert into ekakeibo.group_members (group_id, person_id, role, joined_at)
  values (p_group, v_person, p_role, p_joined_at)
  on conflict do nothing;
  return v_person;
end
$$;

-- The budget of each month as the file has it, in place of what the triggers of 0447 wrote while the
-- budgets were loaded. Only ever rows of the person of this session.
create function ekakeibo.import_budget_months(p_rows jsonb) returns void
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_me uuid := ekakeibo.current_person();
begin
  if v_me is null then
    raise exception 'signed out' using errcode = 'insufficient_privilege';
  end if;
  delete from ekakeibo.budget_months where owner_id = v_me;
  insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
  select (r->>'budgetId')::uuid, (r->>'month')::date, v_me, (r->>'categoryId')::uuid, r->>'kind', r->>'currency',
    (r->>'amount')::numeric, r->>'period'
  from jsonb_array_elements(p_rows) r;
end
$$;

revoke all on function
  ekakeibo.known_addresses(text[]),
  ekakeibo.import_group(uuid, text, timestamptz, text, timestamptz),
  ekakeibo.import_group_member(uuid, text, text, text, timestamptz),
  ekakeibo.import_budget_months(jsonb)
from public;
grant execute on function
  ekakeibo.known_addresses(text[]),
  ekakeibo.import_group(uuid, text, timestamptz, text, timestamptz),
  ekakeibo.import_group_member(uuid, text, text, text, timestamptz),
  ekakeibo.import_budget_months(jsonb)
to ekakeibo_server;
