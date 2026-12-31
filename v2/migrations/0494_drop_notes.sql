-- The old notes on accounts go. 0493 made a transaction tagged is_note of each, and nothing has read
-- the table since. No data is carried over.

-- The entries in no account were numbered from the sequence of the notes (0448). They get one of
-- their own, which goes on where the old one stood.
create sequence ekakeibo.loose_entries_seq_seq owned by ekakeibo.loose_entries.seq;
select setval('ekakeibo.loose_entries_seq_seq', last_value, is_called) from ekakeibo.notes_seq_seq;
alter table ekakeibo.loose_entries alter column seq set default nextval('ekakeibo.loose_entries_seq_seq');
grant usage on sequence ekakeibo.loose_entries_seq_seq to ekakeibo_server;

-- With the table go its policies (see_own, see_shared, add, delete_own), its indexes (notes_owner,
-- notes_account, notes_author, notes_category), its sequence and what ekakeibo_server was granted on both.
drop table ekakeibo.notes;
