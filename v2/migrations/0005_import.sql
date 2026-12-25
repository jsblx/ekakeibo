-- Importing bank files: what was saved together, and how rows get a category by themselves.

-- One saved file, so that it can be undone as a whole. The file itself is not kept.
create table ekakeibo.imports (
  -- Made by the client, so that sending the same import twice cannot save it twice.
  id uuid primary key,
  seq bigint generated always as identity unique,
  owner_id uuid not null,
  account_id uuid not null,
  file_name text not null check (length(btrim(file_name)) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (account_id, owner_id) references ekakeibo.accounts (id, owner_id) on delete cascade
);
create index imports_owner on ekakeibo.imports (owner_id, seq);
create index imports_account on ekakeibo.imports (account_id);

-- A description that has all of these words gets this category.
create table ekakeibo.category_rules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  words text not null check (length(btrim(words)) between 1 and 80),
  category_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (category_id, owner_id) references ekakeibo.categories (id, owner_id) on delete cascade
);
create unique index category_rules_words on ekakeibo.category_rules (owner_id, lower(words));
create index category_rules_category on ekakeibo.category_rules (category_id);

-- What stays the same each time a merchant is on a statement: "SHOP #0123 03/04" is "shop".
create function ekakeibo.merchant_key(p_description text) returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$ select btrim(regexp_replace(lower(p_description), '[0-9[:punct:][:space:]]+', ' ', 'g')) $$;

alter table ekakeibo.transactions
  add column import_id uuid,
  -- The memory for merchants is the transactions themselves: the last category given to one counts.
  -- So correcting a category or undoing an import also corrects the memory.
  add column merchant text generated always as (ekakeibo.merchant_key(description)) stored,
  -- Not "cascade": when the account of an import is deleted, a transaction that was moved to another
  -- account has to stay. Undoing deletes the transactions itself.
  add foreign key (import_id, owner_id) references ekakeibo.imports (id, owner_id)
    on delete set null (import_id);
create index transactions_import on ekakeibo.transactions (import_id) where import_id is not null;
create index transactions_merchant on ekakeibo.transactions (owner_id, merchant, date, seq)
  include (category_id) where category_id is not null;

alter table ekakeibo.imports enable row level security;
alter table ekakeibo.category_rules enable row level security;

create policy own on ekakeibo.imports for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));
create policy own on ekakeibo.category_rules for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));

-- Which import a transaction came with is written once and never changed.
grant select, insert (id, owner_id, account_id, file_name), delete on ekakeibo.imports to ekakeibo_server;
grant select, insert (owner_id, words, category_id), update (words, category_id), delete
  on ekakeibo.category_rules to ekakeibo_server;
grant insert (import_id) on ekakeibo.transactions to ekakeibo_server;
grant execute on function ekakeibo.merchant_key(text) to ekakeibo_server;
