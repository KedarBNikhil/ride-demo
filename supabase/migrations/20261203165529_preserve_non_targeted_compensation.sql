-- A targeted redemption supplies the company-funded share. Preserve the
-- caller's original value for all other rides, including historical policies.
create or replace function private.targeted_offer_compensation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_amount numeric;
begin
  select discount_amount into v_amount from private.targeted_offer_redemptions
    where ride_id = new.ride_id and state = 'completed';
  if found then new.total_company_payable := v_amount; end if;
  return new;
end;
$$;
