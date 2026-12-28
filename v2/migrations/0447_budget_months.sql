-- The budget of each month. A budget keeps only what it is now, so without this a change would also
-- replace what was planned in the months before.
--
-- The number is the one of the task and not the next free one, so that another migration made at the
-- same time cannot take it too. This one needs only 0004.

-- One row for each month in which a budget was made, changed or deleted. It holds from that month on,
-- until the next row of the same budget.
create table ekakeibo.budget_months (
  -- Not a foreign key: the past stays when the budget is deleted.
  budget_id uuid not null,
  month date not null check (extract(day from month) = 1),
  owner_id uuid not null references ekakeibo.people on delete cascade,
  -- Not a foreign key either. With it, a change of the category also reaches budgets deleted before.
  category_id uuid not null,
  -- As the category has it. Kept here, because the category can be deleted too.
  kind text not null check (kind in ('income', 'spending')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- For one month or one year, as in the budget. Null: there is no budget from this month on.
  amount numeric check (scale(amount) <= 4 and amount >= 0 and amount < 1e13),
  period text not null check (period in ('monthly', 'yearly')),
  primary key (budget_id, month)
);
create index budget_months_owner on ekakeibo.budget_months (owner_id);
create index budget_months_category on ekakeibo.budget_months (category_id);

-- What was planned before today is not known. So the months before this one stay without a budget.
insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
select b.id, date_trunc('month', now() at time zone 'UTC')::date, b.owner_id, b.category_id, c.kind, b.currency, b.amount,
  b.period
from ekakeibo.budgets b join ekakeibo.categories c on c.id = b.category_id;

alter table ekakeibo.budget_months enable row level security;
create policy see_own on ekakeibo.budget_months for select to ekakeibo_server
  using (owner_id = (select ekakeibo.current_person()));
-- The server may only read it. All rows come from the triggers below, so no request can change the past.
grant select on ekakeibo.budget_months to ekakeibo_server;

-- The first day of the month that it is where the person is, which only their device knows. The clock
-- of a device can be wrong, and no time zone is more than a day away from UTC, so more does not count.
create function ekakeibo.this_month() returns date
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select date_trunc('month', least(greatest(
    coalesce(nullif(current_setting('ekakeibo.today', true), '')::date, utc.day), utc.day - 1), utc.day + 1))::date
  from (select (now() at time zone 'UTC')::date as day) utc
$$;

-- These run as the owner of the tables, because the server may not write here.
create function ekakeibo.keep_budget_month() returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  this_month constant date := ekakeibo.this_month();
begin
  if tg_op = 'DELETE' then
    delete from ekakeibo.budget_months where budget_id = old.id and month >= this_month;
    -- Only if there is a past to end. Nobody is left to keep it for if the person is being deleted.
    insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
    select h.budget_id, this_month, h.owner_id, h.category_id, h.kind, h.currency, null, h.period
    from ekakeibo.budget_months h
    where h.budget_id = old.id and exists (select from ekakeibo.people p where p.id = old.owner_id)
    order by h.month desc limit 1;
  else
    -- Also a later month, which a device in another time zone can have been in already.
    delete from ekakeibo.budget_months where budget_id = new.id and month >= this_month;
    insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
    select new.id, this_month, new.owner_id, new.category_id, c.kind, new.currency, new.amount, new.period
    from ekakeibo.categories c where c.id = new.category_id;
  end if;
  return null;
end
$$;
create trigger keep_budget_month after insert or update or delete on ekakeibo.budgets
  for each row execute function ekakeibo.keep_budget_month();

-- Whether a category is income or spending counts for all of its transactions, old ones too. So it
-- does for its budgets, also for those that were deleted since.
create function ekakeibo.keep_budget_kind() returns trigger
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  update ekakeibo.budget_months set kind = new.kind where category_id = new.id;
  return null;
end
$$;
create trigger keep_budget_kind after update of kind on ekakeibo.categories
  for each row when (old.kind <> new.kind) execute function ekakeibo.keep_budget_kind();
