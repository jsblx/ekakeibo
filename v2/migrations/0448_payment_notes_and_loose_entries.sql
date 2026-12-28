-- Notes on payments, and money that is in no account yet: lent, owed or paid ahead.
--
-- The number is that of the task (JV-448) and not the next free one, so that a migration written at
-- the same time cannot have it too.

-- --- Notes on a payment and on the parts of a split ---

alter table ekakeibo.transactions
  -- About the whole payment. All parts of a split have the same, as they have its day and description.
  -- Longer than anybody types at once: joining a split puts the notes of its parts in here too.
  add column note text check (length(btrim(note)) between 1 and 5000),
  -- Null once the person is gone. The owner of the account may change every note, a member only theirs.
  add column note_author_id uuid references ekakeibo.people on delete set null,
  -- About this part alone.
  add column part_note text check (length(btrim(part_note)) between 1 and 80),
  add column part_note_author_id uuid references ekakeibo.people on delete set null,
  add check (note is not null or note_author_id is null),
  add check (part_note is not null or part_note_author_id is null),
  add check (part_note is null or split_id is not null);
create index transactions_note_author on ekakeibo.transactions (note_author_id)
  where note_author_id is not null;
create index transactions_part_note_author on ekakeibo.transactions (part_note_author_id)
  where part_note_author_id is not null;

-- For the owner; the rule change_own keeps a member from it, who has the function below.
grant insert (note, note_author_id, part_note, part_note_author_id),
  update (note, note_author_id, part_note, part_note_author_id)
  on ekakeibo.transactions to ekakeibo_server;

-- Sets, changes or takes away (null) the note of a payment, or of one part of it. The owner of the
-- account may do so always, somebody it is shared with only where there is no note yet or one of their
-- own. Runs as the owner of the tables, as set_transaction_category() does, and so checks the person
-- itself. False if there is nothing that the person of this session may change.
create function ekakeibo.set_transaction_note(p_transaction uuid, p_note text, p_of_part boolean) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_me uuid := ekakeibo.current_person();
  v_row ekakeibo.transactions%rowtype;
begin
  -- Locked first, so that a split that is being saved is done and all of its parts get the note.
  select t.* into v_row from ekakeibo.transactions t
  where t.id = p_transaction
    and (
      t.owner_id = v_me
      or exists (
        select from ekakeibo.account_shares s
        where s.account_id = t.account_id and s.person_id = v_me
      )
    )
  for update of t;
  if not found then
    return false;
  end if;

  if p_of_part then
    if v_row.split_id is null
      or (v_row.owner_id <> v_me and v_row.part_note is not null
        and v_row.part_note_author_id is distinct from v_me)
    then
      return false;
    end if;
    update ekakeibo.transactions t
    set part_note = p_note,
      part_note_author_id = case
        when p_note is null then null
        when p_note = t.part_note then t.part_note_author_id
        else v_me end
    where t.id = p_transaction;
  else
    if v_row.owner_id <> v_me and v_row.note is not null and v_row.note_author_id is distinct from v_me then
      return false;
    end if;
    update ekakeibo.transactions t
    set note = p_note,
      note_author_id = case
        when p_note is null then null
        when p_note = t.note then t.note_author_id
        else v_me end
    where t.id = p_transaction or (t.split_id = v_row.split_id and t.owner_id = v_row.owner_id);
  end if;
  return true;
end
$$;
grant execute on function ekakeibo.set_transaction_note(uuid, text, boolean) to ekakeibo_server;

-- --- Entries that are not in an account ---

-- A table of its own and not transactions without an account: so no balance, budget or report can
-- count one by mistake. Only the person who wrote it sees it.
create table ekakeibo.loose_entries (
  id uuid primary key default gen_random_uuid(),
  -- Numbered together with the notes on accounts, because the list of notes shows both.
  seq bigint not null unique default nextval('ekakeibo.notes_seq_seq'),
  owner_id uuid not null references ekakeibo.people on delete cascade,
  category_id uuid,
  date date not null check (date between '1900-01-01' and '2199-12-31'),
  description text not null check (length(btrim(description)) between 1 and 200),
  -- Below zero is money that went out.
  amount numeric not null check (scale(amount) <= 4 and abs(amount) < 1e13),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  note text check (length(btrim(note)) between 1 and 5000),
  created_at timestamptz not null default now(),
  foreign key (category_id, owner_id) references ekakeibo.categories (id, owner_id)
    on delete set null (category_id)
);
create index loose_entries_owner on ekakeibo.loose_entries (owner_id, date, seq);
create index loose_entries_category on ekakeibo.loose_entries (category_id);

alter table ekakeibo.loose_entries enable row level security;
create policy own on ekakeibo.loose_entries for all to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()))
  with check (owner_id = (select ekakeibo.current_person()));

grant select, insert (owner_id, category_id, date, description, amount, currency, note),
  update (category_id, date, description, amount, currency, note), delete
  on ekakeibo.loose_entries to ekakeibo_server;
-- A default that takes the next number needs this; an identity column would not.
grant usage on sequence ekakeibo.notes_seq_seq to ekakeibo_server;

-- --- The notes that there are ---

-- A note without an account was seen by its author alone, who is also its owner (a check on the table
-- says so). It becomes an entry of that person, with the same id, day and place in the order. One
-- statement takes it out and puts it in, so none can get lost on the way.
with moved as (
  delete from ekakeibo.notes where account_id is null
  returning id, seq, owner_id, category_id, date, description, amount, currency, created_at
)
insert into ekakeibo.loose_entries (id, seq, owner_id, category_id, date, description, amount, currency, created_at)
select id, seq, owner_id, category_id, date, description, amount, currency, created_at from moved;

-- A note on an account stays as it is, seen by whoever sees the account. Nothing says which payment it
-- is about, so none is guessed.
alter table ekakeibo.notes alter column account_id set not null;
