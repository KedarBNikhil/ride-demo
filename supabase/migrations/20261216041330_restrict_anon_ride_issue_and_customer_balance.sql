-- Both operations are for signed-in ride participants. Recreated functions
-- inherited default PUBLIC/anon execute grants; keep existing signed-in access.
revoke execute on function public.captain_payment_issue_for_ride(uuid) from public, anon;
revoke execute on function public.customer_outstanding_sawaari_balance() from public, anon;
grant execute on function public.captain_payment_issue_for_ride(uuid) to authenticated, service_role;
grant execute on function public.customer_outstanding_sawaari_balance() to authenticated, service_role;
