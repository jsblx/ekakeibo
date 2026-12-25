-- Transfers between one's own accounts, transactions split into parts, and what suggested rules are
-- made from.

alter table ekakeibo.transactions
  -- The two sides of a transfer have the same id here. Money that only moved is neither spending nor
  -- income, so the sums by category leave both sides out. Balances count them.
  add column transfer_id uuid,
  -- The parts of one split transaction have the same id here. Each part is a row with its own amount
  -- and category, so every sum by category counts it without knowing about splits.
  add column split_id uuid,
  -- When a person gave this transaction its category by hand. Repeated ones suggest a rule.
  add column corrected_at timestamptz,
  add check (transfer_id is null or amount <> 0);

-- At most one side going out and one coming in.
create unique index transactions_transfer on ekakeibo.transactions (transfer_id, (amount > 0))
  where transfer_id is not null;
create index transactions_split on ekakeibo.transactions (split_id) where split_id is not null;
create index transactions_corrected on ekakeibo.transactions (owner_id, corrected_at)
  where corrected_at is not null;
-- For finding the other side of a transfer by its amount.
create index transactions_unpaired on ekakeibo.transactions (owner_id, amount, date)
  where transfer_id is null;

-- Parts and sides of a transfer say nothing about what a merchant sells.
drop index ekakeibo.transactions_merchant;
create index transactions_merchant on ekakeibo.transactions (owner_id, merchant, date, seq)
  include (category_id) where category_id is not null and split_id is null and transfer_id is null;

-- One side alone is no transfer, and two sides stop fitting when one of them changes. So deleting a
-- side, or changing its amount or account, ends the transfer for both.
create function ekakeibo.leave_transfer() returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  new.transfer_id := null;
  return new;
end
$$;

-- Runs as the owner of the tables, because a side can also go with its account. It only ever touches
-- the other side of the same owner.
create function ekakeibo.end_transfer() returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update ekakeibo.transactions set transfer_id = null
  where transfer_id = old.transfer_id and owner_id = old.owner_id;
  return null;
end
$$;

create trigger transactions_leave_transfer before update of amount, account_id on ekakeibo.transactions
  for each row
  when (old.transfer_id is not null and (new.amount <> old.amount or new.account_id <> old.account_id))
  execute function ekakeibo.leave_transfer();
create trigger transactions_end_transfer_on_change after update of amount, account_id on ekakeibo.transactions
  for each row
  when (old.transfer_id is not null and (new.amount <> old.amount or new.account_id <> old.account_id))
  execute function ekakeibo.end_transfer();
create trigger transactions_end_transfer_on_delete after delete on ekakeibo.transactions
  for each row
  when (old.transfer_id is not null)
  execute function ekakeibo.end_transfer();

-- Here and not in the server, so that the change of a member is noted too.
create function ekakeibo.note_correction() returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  new.corrected_at := case when new.category_id is not null then clock_timestamp() end;
  return new;
end
$$;
create trigger transactions_note_correction before update of category_id on ekakeibo.transactions
  for each row
  when (new.category_id is distinct from old.category_id)
  execute function ekakeibo.note_correction();

-- Suggestions that somebody said no to, so that they are not made again.
create table ekakeibo.dismissed_suggestions (
  owner_id uuid not null references ekakeibo.people on delete cascade,
  kind text not null check (kind in ('transfer', 'rule')),
  -- What was suggested: the two transactions, or the category and the words.
  key text not null check (length(key) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (owner_id, kind, key)
);
alter table ekakeibo.dismissed_suggestions enable row level security;
create policy own on ekakeibo.dismissed_suggestions for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));

grant select, insert (owner_id, kind, key) on ekakeibo.dismissed_suggestions to ekakeibo_server;
-- A member gets none of this: the rule change_own lets only the owner change a transaction.
grant insert (split_id, corrected_at), update (transfer_id, split_id) on ekakeibo.transactions to ekakeibo_server;
