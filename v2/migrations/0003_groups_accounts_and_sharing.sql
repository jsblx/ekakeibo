-- Groups (households), the accounts of each person, and who an account is shared with.
--
-- An account is shared with one person at a time, through a group that both belong to. So nobody who
-- joins a group later sees anything without being asked for, and the foreign keys below take a share
-- away by themselves as soon as either of the two is no longer in that group.

create table ekakeibo.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);

create table ekakeibo.group_members (
  group_id uuid not null references ekakeibo.groups on delete cascade,
  person_id uuid not null references ekakeibo.people on delete cascade,
  -- The manager invites and removes people. Being one gives no view of anybody's accounts.
  role text not null check (role in ('manager', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, person_id)
);
create index group_members_person on ekakeibo.group_members (person_id);

-- Only open invitations: accepting, declining or taking one back deletes it.
create table ekakeibo.invitations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references ekakeibo.groups on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  invited_by uuid not null references ekakeibo.people on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  unique (group_id, email)
);
create index invitations_email on ekakeibo.invitations (email);
create index invitations_invited_by on ekakeibo.invitations (invited_by);

create table ekakeibo.accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references ekakeibo.people on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  -- Any ISO 4217 code, so that a new currency needs no change here. The server knows which are offered.
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index accounts_owner on ekakeibo.accounts (owner_id);

create table ekakeibo.account_shares (
  account_id uuid not null,
  owner_id uuid not null,
  group_id uuid not null,
  person_id uuid not null,
  shared_at timestamptz not null default now(),
  primary key (account_id, group_id, person_id),
  check (person_id <> owner_id),
  foreign key (account_id, owner_id) references ekakeibo.accounts (id, owner_id) on delete cascade,
  foreign key (group_id, owner_id) references ekakeibo.group_members on delete cascade,
  foreign key (group_id, person_id) references ekakeibo.group_members on delete cascade
);
create index account_shares_owner on ekakeibo.account_shares (group_id, owner_id);
create index account_shares_person on ekakeibo.account_shares (group_id, person_id);
create index account_shares_person_account on ekakeibo.account_shares (person_id, account_id);

alter table ekakeibo.groups enable row level security;
alter table ekakeibo.group_members enable row level security;
alter table ekakeibo.invitations enable row level security;
alter table ekakeibo.accounts enable row level security;
alter table ekakeibo.account_shares enable row level security;

-- These two run as the owner of the tables. Inside a rule on group_members, a plain query on
-- group_members would start the same rule again without end.
create function ekakeibo.my_group_ids() returns setof uuid
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$ select group_id from ekakeibo.group_members where person_id = ekakeibo.current_person() $$;

create function ekakeibo.my_managed_group_ids() returns setof uuid
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select group_id from ekakeibo.group_members
  where person_id = ekakeibo.current_person() and role = 'manager'
$$;

create policy see on ekakeibo.people for select to ekakeibo_server
  using (
    id = (select ekakeibo.current_person())
    or id in (
      select m.person_id from ekakeibo.group_members m
      where m.group_id in (select ekakeibo.my_group_ids())
    )
  );
create policy rename_self on ekakeibo.people for update to ekakeibo_server
  using (id = (select ekakeibo.current_person()))
  with check (id = (select ekakeibo.current_person()));

create policy see on ekakeibo.groups for select to ekakeibo_server
  using (id in (select ekakeibo.my_group_ids()));
create policy rename_managed on ekakeibo.groups for update to ekakeibo_server
  using (id in (select ekakeibo.my_managed_group_ids()))
  with check (id in (select ekakeibo.my_managed_group_ids()));
create policy delete_managed on ekakeibo.groups for delete to ekakeibo_server
  using (id in (select ekakeibo.my_managed_group_ids()));

create policy see on ekakeibo.group_members for select to ekakeibo_server
  using (group_id in (select ekakeibo.my_group_ids()));
-- A member may leave and the manager may remove others. The manager cannot leave, or nobody could
-- manage the group any more, but can delete it.
create policy leave_or_remove on ekakeibo.group_members for delete to ekakeibo_server
  using (
    role = 'member'
    and (
      person_id = (select ekakeibo.current_person())
      or group_id in (select ekakeibo.my_managed_group_ids())
    )
  );

create policy see on ekakeibo.invitations for select to ekakeibo_server
  using (
    group_id in (select ekakeibo.my_managed_group_ids())
    or email = (select p.email from ekakeibo.people p where p.id = ekakeibo.current_person())
  );
create policy invite on ekakeibo.invitations for insert to ekakeibo_server
  with check (
    invited_by = (select ekakeibo.current_person())
    and group_id in (select ekakeibo.my_managed_group_ids())
  );
create policy take_back_or_decline on ekakeibo.invitations for delete to ekakeibo_server
  using (
    group_id in (select ekakeibo.my_managed_group_ids())
    or email = (select p.email from ekakeibo.people p where p.id = ekakeibo.current_person())
  );

create policy see_own on ekakeibo.accounts for select to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));
create policy see_shared on ekakeibo.accounts for select to ekakeibo_server
  using (
    id in (
      select s.account_id from ekakeibo.account_shares s
      where s.person_id = (select ekakeibo.current_person())
    )
  );
create policy add_own on ekakeibo.accounts for insert to ekakeibo_server
  with check (owner_id = (select ekakeibo.current_person()));
create policy rename_own on ekakeibo.accounts for update to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));
create policy delete_own on ekakeibo.accounts for delete to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));

-- The owner sees all shares of the account, everybody else only the one made for them.
create policy see on ekakeibo.account_shares for select to ekakeibo_server
  using (
    owner_id = (select ekakeibo.current_person())
    or person_id = (select ekakeibo.current_person())
  );
create policy share_own on ekakeibo.account_shares for insert to ekakeibo_server
  with check (owner_id = (select ekakeibo.current_person()));
create policy unshare_own on ekakeibo.account_shares for delete to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));

-- What the rules leave open is closed here: for example, nobody can change the owner or the currency
-- of an account, or make themselves a member of a group.
grant select, update (display_name) on ekakeibo.people to ekakeibo_server;
grant select, update (name), delete on ekakeibo.groups to ekakeibo_server;
grant select, delete on ekakeibo.group_members to ekakeibo_server;
grant select, insert (group_id, email, invited_by), delete on ekakeibo.invitations to ekakeibo_server;
grant select, insert (owner_id, name, currency), update (name), delete on ekakeibo.accounts to ekakeibo_server;
grant select, insert (account_id, owner_id, group_id, person_id), delete
  on ekakeibo.account_shares to ekakeibo_server;

-- A group and its first member have to come into being together.
create function ekakeibo.create_group(p_name text) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_group uuid;
begin
  if ekakeibo.current_person() is null then
    raise exception 'signed out' using errcode = 'insufficient_privilege';
  end if;
  insert into ekakeibo.groups (name) values (btrim(p_name)) returning id into v_group;
  insert into ekakeibo.group_members (group_id, person_id, role)
  values (v_group, ekakeibo.current_person(), 'manager');
  return v_group;
end
$$;

-- The invited person is not in the group yet, so the rules hide its name and who invited them.
create function ekakeibo.my_invitations()
returns table (id uuid, group_name text, invited_by_name text, expires_at timestamptz)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select i.id, g.name, inviter.display_name, i.expires_at
  from ekakeibo.people me
  join ekakeibo.invitations i on i.email = me.email and i.expires_at > now()
  join ekakeibo.groups g on g.id = i.group_id
  join ekakeibo.people inviter on inviter.id = i.invited_by
  where me.id = ekakeibo.current_person()
  order by i.created_at, i.id
$$;

-- False if there is no such invitation for the person of this session.
create function ekakeibo.accept_invitation(p_id uuid) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_group uuid;
begin
  delete from ekakeibo.invitations i using ekakeibo.people me
  where i.id = p_id and i.expires_at > now()
    and me.id = ekakeibo.current_person() and me.email = i.email
  returning i.group_id into v_group;
  if v_group is null then
    return false;
  end if;
  insert into ekakeibo.group_members (group_id, person_id, role)
  values (v_group, ekakeibo.current_person(), 'member')
  on conflict do nothing;
  return true;
end
$$;

grant execute on function
  ekakeibo.my_group_ids(),
  ekakeibo.my_managed_group_ids(),
  ekakeibo.create_group(text),
  ekakeibo.my_invitations(),
  ekakeibo.accept_invitation(uuid)
to ekakeibo_server;
