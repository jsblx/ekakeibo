-- All tables of the app go into their own schema. Nothing but the owner may create objects in it.
create schema ekakeibo;
revoke all on schema ekakeibo from public;
revoke create on schema public from public;
