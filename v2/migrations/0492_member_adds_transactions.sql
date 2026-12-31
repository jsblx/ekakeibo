-- Somebody an account is shared with may add a transaction to it. The transaction belongs to the
-- owner of the account, as every transaction does; who wrote it is kept here.

alter table ekakeibo.transactions
  -- Null means the owner of the account wrote it, as for every row so far. Also null once the person is gone.
  add column author_id uuid references ekakeibo.people on delete set null;
create index transactions_author on ekakeibo.transactions (author_id) where author_id is not null;

grant insert (author_id) on ekakeibo.transactions to ekakeibo_server;

-- Beside add_own. A plain payment only: no part of a split and no side of a transfer. Changing and
-- deleting stay with the owner (change_own, delete_own).
create policy add_shared on ekakeibo.transactions for insert to ekakeibo_server
  with check (
    author_id = (select ekakeibo.current_person())
    and account_id in (
      select s.account_id from ekakeibo.account_shares s
      where s.person_id = (select ekakeibo.current_person())
    )
    and split_id is null
    and transfer_id is null
  );
