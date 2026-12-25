-- The books of each person: categories, transactions, budgets, notes, favourites and projects.
--
-- Everything belongs to one person, its owner_id. What is on an account belongs to the owner of the
-- account, also when somebody else wrote it. The foreign keys with two columns hold that together: a
-- transaction can only have a category of the same owner.

alter table ekakeibo.accounts
  add column opening_balance numeric not null default 0
    check (scale(opening_balance) <= 4 and abs(opening_balance) < 1e13),
  -- So that a note on an account cannot be in another currency.
  add unique (id, owner_id, currency);

create table ekakeibo.categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references ekakeibo.people on delete cascade,
  -- As in the sheet of V1, for example "Outflow:Rent".
  code text not null check (length(btrim(code)) between 1 and 80),
  item text not null check (length(btrim(item)) between 1 and 80),
  category text not null check (length(btrim(category)) between 1 and 80),
  kind text not null check (kind in ('income', 'spending')),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);
create unique index categories_code on ekakeibo.categories (owner_id, lower(code));

create table ekakeibo.transactions (
  id uuid primary key default gen_random_uuid(),
  -- The order within a day.
  seq bigint generated always as identity unique,
  account_id uuid not null,
  owner_id uuid not null,
  category_id uuid,
  date date not null check (date between '1900-01-01' and '2199-12-31'),
  description text not null check (length(btrim(description)) between 1 and 200),
  -- Below zero is money going out. The currency is the account's.
  amount numeric not null check (scale(amount) <= 4 and abs(amount) < 1e13),
  created_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references ekakeibo.accounts (id, owner_id) on delete cascade,
  foreign key (category_id, owner_id) references ekakeibo.categories (id, owner_id)
    on delete set null (category_id)
);
-- With the amount in it, a running balance needs nothing but the index.
create index transactions_account on ekakeibo.transactions (account_id, date, seq) include (amount);
create index transactions_category on ekakeibo.transactions (category_id, date);

create table ekakeibo.budgets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  category_id uuid not null,
  -- Counts the transactions of the category on accounts in this currency.
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- For one month or one year.
  amount numeric not null check (scale(amount) <= 4 and amount >= 0 and amount < 1e13),
  period text not null check (period in ('monthly', 'yearly')),
  created_at timestamptz not null default now(),
  unique (category_id, currency),
  foreign key (category_id, owner_id) references ekakeibo.categories (id, owner_id) on delete cascade
);
create index budgets_owner on ekakeibo.budgets (owner_id);

create table ekakeibo.notes (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  -- Without an account only the author sees the note. On an account, everybody who sees the account.
  account_id uuid,
  owner_id uuid not null references ekakeibo.people on delete cascade,
  author_id uuid not null references ekakeibo.people on delete cascade,
  category_id uuid,
  date date not null check (date between '1900-01-01' and '2199-12-31'),
  description text not null check (length(btrim(description)) between 1 and 200),
  amount numeric not null check (scale(amount) <= 4 and abs(amount) < 1e13),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  check (account_id is not null or owner_id = author_id),
  foreign key (account_id, owner_id, currency) references ekakeibo.accounts (id, owner_id, currency)
    on delete cascade,
  foreign key (category_id, owner_id) references ekakeibo.categories (id, owner_id)
    on delete set null (category_id)
);
create index notes_owner on ekakeibo.notes (owner_id, date, seq);
create index notes_account on ekakeibo.notes (account_id, date, seq);
create index notes_author on ekakeibo.notes (author_id);
create index notes_category on ekakeibo.notes (category_id);

-- The lines that a person keeps at the top of Budgets or Cash Flow, in their own order.
create table ekakeibo.favourites (
  person_id uuid not null references ekakeibo.people on delete cascade,
  list text not null check (list in ('budgets', 'cash-flow')),
  category_id uuid not null references ekakeibo.categories on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  position integer not null,
  primary key (person_id, list, category_id, currency)
);
create index favourites_category on ekakeibo.favourites (category_id);

-- A project is paid in two currencies, for example a house built abroad.
create table ekakeibo.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references ekakeibo.people on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  other_currency text not null check (other_currency ~ '^[A-Z]{3}$'),
  -- In "currency". Null is a project without a budget.
  budget numeric check (scale(budget) <= 4 and budget >= 0 and budget < 1e13),
  created_at timestamptz not null default now(),
  check (currency <> other_currency),
  unique (id, owner_id)
);
create index projects_owner on ekakeibo.projects (owner_id);

create table ekakeibo.project_entries (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  owner_id uuid not null,
  date date not null check (date between '1900-01-01' and '2199-12-31'),
  description text not null check (length(btrim(description)) between 1 and 200),
  -- A cost. Below zero is money that came back.
  amount numeric not null check (scale(amount) <= 4 and abs(amount) < 1e13),
  -- Whether the amount is in the other currency of the project.
  in_other boolean not null,
  -- How much of the other currency one unit of the main one is, and the day that this was so. Each
  -- entry keeps its own, so that a later rate never changes what was paid before.
  rate numeric not null check (scale(rate) <= 8 and rate > 0 and rate < 1e9),
  rate_date date not null check (rate_date between '1900-01-01' and '2199-12-31'),
  created_at timestamptz not null default now(),
  foreign key (project_id, owner_id) references ekakeibo.projects (id, owner_id) on delete cascade
);
create index project_entries_project on ekakeibo.project_entries (project_id, date, seq);

alter table ekakeibo.categories enable row level security;
alter table ekakeibo.transactions enable row level security;
alter table ekakeibo.budgets enable row level security;
alter table ekakeibo.notes enable row level security;
alter table ekakeibo.favourites enable row level security;
alter table ekakeibo.projects enable row level security;
alter table ekakeibo.project_entries enable row level security;

-- Whoever sees an account of a person also sees the names of that person's categories, without any
-- amounts: they are what a member chooses from.
create policy see_own on ekakeibo.categories for select to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));
create policy see_shared on ekakeibo.categories for select to ekakeibo_server
  using (
    owner_id in (
      select s.owner_id from ekakeibo.account_shares s
      where s.person_id = (select ekakeibo.current_person())
    )
  );
create policy add_own on ekakeibo.categories for insert to ekakeibo_server
  with check (owner_id = (select ekakeibo.current_person()));
create policy change_own on ekakeibo.categories for update to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));
create policy delete_own on ekakeibo.categories for delete to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));

create policy see_own on ekakeibo.transactions for select to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));
create policy see_shared on ekakeibo.transactions for select to ekakeibo_server
  using (
    account_id in (
      select s.account_id from ekakeibo.account_shares s
      where s.person_id = (select ekakeibo.current_person())
    )
  );
create policy add_own on ekakeibo.transactions for insert to ekakeibo_server
  with check (owner_id = (select ekakeibo.current_person()));
-- A member may change nothing here. For the category there is set_transaction_category() below.
create policy change_own on ekakeibo.transactions for update to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));
create policy delete_own on ekakeibo.transactions for delete to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));

create policy own on ekakeibo.budgets for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));

create policy see_own on ekakeibo.notes for select to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));
create policy see_shared on ekakeibo.notes for select to ekakeibo_server
  using (
    account_id in (
      select s.account_id from ekakeibo.account_shares s
      where s.person_id = (select ekakeibo.current_person())
    )
  );
create policy add on ekakeibo.notes for insert to ekakeibo_server
  with check (
    author_id = (select ekakeibo.current_person())
    and (
      owner_id = (select ekakeibo.current_person())
      or account_id in (
        select s.account_id from ekakeibo.account_shares s
        where s.person_id = (select ekakeibo.current_person())
      )
    )
  );
-- The owner of the account may delete every note on it, a member only their own.
create policy delete_own on ekakeibo.notes for delete to ekakeibo_server
  using (
    owner_id = (select ekakeibo.current_person())
    or (
      author_id = (select ekakeibo.current_person())
      and account_id in (
        select s.account_id from ekakeibo.account_shares s
        where s.person_id = (select ekakeibo.current_person())
      )
    )
  );

create policy own on ekakeibo.favourites for all to ekakeibo_server
  using (person_id = (select ekakeibo.current_person()))
  with check (
    person_id = (select ekakeibo.current_person())
    -- Only a category that this person sees; the rules of that table count here too.
    and category_id in (select c.id from ekakeibo.categories c)
  );

create policy own on ekakeibo.projects for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));
create policy own on ekakeibo.project_entries for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));

-- Nobody can move a record to another owner, or change the currency of a budget or a project.
grant insert (opening_balance), update (opening_balance) on ekakeibo.accounts to ekakeibo_server;
grant select, insert (owner_id, code, item, category, kind), update (code, item, category, kind), delete
  on ekakeibo.categories to ekakeibo_server;
grant select, insert (account_id, owner_id, category_id, date, description, amount),
  update (account_id, category_id, date, description, amount), delete
  on ekakeibo.transactions to ekakeibo_server;
grant select, insert (owner_id, category_id, currency, amount, period), update (amount, period), delete
  on ekakeibo.budgets to ekakeibo_server;
grant select,
  insert (account_id, owner_id, author_id, category_id, date, description, amount, currency), delete
  on ekakeibo.notes to ekakeibo_server;
grant select, insert, delete on ekakeibo.favourites to ekakeibo_server;
grant select, insert (owner_id, name, currency, other_currency, budget), update (name, budget), delete
  on ekakeibo.projects to ekakeibo_server;
grant select, insert (project_id, owner_id, date, description, amount, in_other, rate, rate_date),
  update (date, description, amount, in_other, rate, rate_date), delete
  on ekakeibo.project_entries to ekakeibo_server;

-- The one change that a member may make to a transaction. Row level security cannot limit a member
-- to one column, so this runs as the owner of the tables and checks the person itself. False if there
-- is no such transaction for the person of this session, or no such category of the account's owner.
create function ekakeibo.set_transaction_category(p_transaction uuid, p_category uuid) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update ekakeibo.transactions t set category_id = p_category
  where t.id = p_transaction
    and (
      t.owner_id = ekakeibo.current_person()
      or exists (
        select from ekakeibo.account_shares s
        where s.account_id = t.account_id and s.person_id = ekakeibo.current_person()
      )
    )
    and (
      p_category is null
      or exists (select from ekakeibo.categories c where c.id = p_category and c.owner_id = t.owner_id)
    );
  return found;
end
$$;
grant execute on function ekakeibo.set_transaction_category(uuid, uuid) to ekakeibo_server;
