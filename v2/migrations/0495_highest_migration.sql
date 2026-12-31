-- The health answer names the highest applied migration, so that a deploy can ask which one runs.
-- The server's role may not read public.schema_migrations, and stays so: this function runs as the
-- owner and gives out one file name, nothing else of the table.
create function ekakeibo.highest_migration() returns text
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select max(name) from public.schema_migrations
$$;
revoke all on function ekakeibo.highest_migration() from public;
grant execute on function ekakeibo.highest_migration() to ekakeibo_server;
