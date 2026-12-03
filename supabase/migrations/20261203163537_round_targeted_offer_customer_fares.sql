-- Do not change an offer's agreed price during an active ride.
lock table private.targeted_offer_redemptions in share row exclusive mode;
do $$ begin
  if exists(select 1 from private.targeted_offer_redemptions where state='reserved') then
    raise exception 'Cannot change offer rounding while an offer is reserved';
  end if;
end $$;

create or replace function private.targeted_offer_amounts(
  p_fare numeric, p_type text, p_percentage numeric, p_maximum_discount numeric
) returns table(customer_charge numeric, company_payable numeric)
language plpgsql immutable set search_path = '' as $$
declare v_discount numeric; v_charge numeric;
begin
  if p_fare is null or p_fare < 0 then raise exception 'Invalid fare'; end if;
  if p_type = 'free_ride' then
    if p_percentage is not null or p_maximum_discount is not null then raise exception 'Invalid free ride'; end if;
    return query select 0::numeric, p_fare;
    return;
  elsif p_type = 'percentage' then
    if p_percentage is null or p_percentage <= 0 or p_percentage >= 100
      or (p_maximum_discount is not null and p_maximum_discount <= 0) then
      raise exception 'Invalid percentage discount';
    end if;
    v_discount := round(p_fare * p_percentage / 100, 2);
    if p_maximum_discount is not null then v_discount := least(v_discount,p_maximum_discount); end if;
    v_charge := private.round_fare_half_down(p_fare - v_discount);
    -- Do not exceed a capped discount merely because the charge rounds down.
    if p_maximum_discount is not null then v_charge := greatest(v_charge,ceil(p_fare-p_maximum_discount)); end if;
    return query select v_charge, p_fare-v_charge;
    return;
  end if;
  raise exception 'Invalid offer type';
end;
$$;
