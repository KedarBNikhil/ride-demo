-- A completed ride may still require payment or support; keep it accessible.
create or replace function public.customer_launch_gate() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select customer_public_enabled from private.launch_gate_preview_settings where singleton), false)
    and not coalesce(private.verified_indian_phone_for_user(auth.uid()) = '+919030279703', false)
    and not exists (
      select 1 from public.rides r where r.customer_id = auth.uid()
        and (r.status not in ('completed', 'cancelled')
          or (r.status = 'completed' and r.payment_status in ('pending', 'declared')))
    );
$$;
