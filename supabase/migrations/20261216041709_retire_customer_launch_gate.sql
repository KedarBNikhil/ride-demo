-- Existing app versions expect this RPC at startup. A false result opens the app.
-- Keep its signature and grants, but remove privileged access and gate behavior.
create or replace function public.customer_launch_gate()
returns boolean language sql stable security invoker set search_path = ''
as $$ select false; $$;

-- The launch gate must no longer reject new customer rides.
drop trigger if exists a_customer_launch_gate on public.rides;
