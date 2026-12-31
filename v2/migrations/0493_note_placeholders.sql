-- A note becomes a transaction like any other, tagged as a placeholder: entered by hand before the
-- bank's record arrives, with its amount and, if the person wants, already split. It counts in every
-- balance, budget and report from the day it is entered.

alter table ekakeibo.transactions
  -- All parts of a split have the same, as they have its day and description.
  add column is_note boolean not null default false,
  -- Set by the merge at import when the bank's amount was another than the placeholder's: the parts
  -- then have to be looked at again. Saving the split takes it away.
  add column splits_to_adjust boolean not null default false;
-- Few are open at a time, and the list of them is asked for by itself.
create index transactions_open_notes on ekakeibo.transactions (owner_id, date) where is_note;

-- Changing stays with the owner (change_own). Somebody an account is shared with may add a plain
-- placeholder as any plain payment, which add_shared lets through as it is: no part of a split.
grant insert (is_note, splits_to_adjust), update (is_note, splits_to_adjust)
  on ekakeibo.transactions to ekakeibo_server;

-- --- The notes that there are ---

-- Each old note on an account becomes a transaction on that account, with the same id, so that it is
-- known which transaction came from which note. In the order they were written, which becomes their
-- order within a day. The table and its rows stay; the server only stops reading them.
insert into ekakeibo.transactions
  (id, owner_id, author_id, account_id, category_id, date, description, amount, created_at, is_note)
select n.id, n.owner_id, case when n.author_id <> n.owner_id then n.author_id end, n.account_id,
  n.category_id, n.date, n.description, n.amount, n.created_at, true
from ekakeibo.notes n
order by n.seq;
