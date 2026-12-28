-- Which changes of a payment are saved already, so that one that is sent again after its answer got
-- lost is not done twice and not refused (JV-491). The key is made up by the device for the request.
-- With a key and nothing in "wanted", nothing more is to be said: the change was done, or a later try
-- took its place before it arrived, and it must not be done any more.
--
-- The number is that of the task and not the next free one, as in 0448.

create table ekakeibo.saved_requests (
  person_id uuid not null references ekakeibo.people on delete cascade,
  key uuid not null,
  saved_at timestamptz not null default now(),
  -- The payment as this save asked for it (day, name, account, amounts, categories, notes): what the
  -- person has seen since, if they change it once more without having got the answer. As personal as the
  -- payment itself, so only that person's own requests read it, no route gives it out, and it goes with
  -- its key: with the next save of that person once it is more than 7 days old.
  wanted jsonb null,
  primary key (person_id, key)
);

alter table ekakeibo.saved_requests enable row level security;
create policy own on ekakeibo.saved_requests for all to ekakeibo_server
  using (person_id = (select ekakeibo.current_person()))
  with check (person_id = (select ekakeibo.current_person()));
grant select, insert (person_id, key, wanted), delete on ekakeibo.saved_requests to ekakeibo_server;

-- A device names the parts that it adds to a payment, so that it knows them again.
grant insert (id) on ekakeibo.transactions to ekakeibo_server;
