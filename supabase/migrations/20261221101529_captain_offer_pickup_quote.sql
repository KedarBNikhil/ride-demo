-- The route and amount shown to a captain are stored server-side until the offer expires.
create table public.captain_offer_pickup_quotes (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.ride_offers(id) on delete cascade,
  captain_id uuid not null,
  distance_meters integer not null,
  duration_seconds integer not null,
  encoded_polyline text not null,
  created_at timestamptz not null default now()
);
alter table public.captain_offer_pickup_quotes enable row level security;
revoke all on public.captain_offer_pickup_quotes from public, anon, authenticated;
grant select, insert, delete on public.captain_offer_pickup_quotes to service_role;
create index captain_offer_pickup_quotes_offer_idx on public.captain_offer_pickup_quotes(offer_id);
alter table public.captain_offer_pickup_quotes
  add column trip_fare numeric not null,
  add column pickup_charge numeric not null;

-- Roll back acceptance if pricing changed after the captain saw the quote.
create function public.accept_ride_offer_with_saved_pickup_quote(p_offer_id uuid, p_captain_id uuid, p_quote_id uuid)
returns public.rides language plpgsql security definer set search_path = '' as $$
declare q public.captain_offer_pickup_quotes; r public.rides;
begin
  select * into q from public.captain_offer_pickup_quotes
    where id = p_quote_id and offer_id = p_offer_id and captain_id = p_captain_id;
  if not found then raise exception 'Pickup quote is no longer available'; end if;
  r := public.accept_ride_offer_with_pickup_route(p_offer_id, p_captain_id, q.distance_meters, q.duration_seconds, q.encoded_polyline);
  if r.pickup_surcharge is distinct from q.pickup_charge or r.estimated_fare is distinct from q.trip_fare
     or r.final_fare is distinct from private.round_fare_half_down(q.trip_fare + q.pickup_charge) then
    raise exception 'Pickup quote changed; request a new quote';
  end if;
  return r;
end $$;
revoke all on function public.accept_ride_offer_with_saved_pickup_quote(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.accept_ride_offer_with_saved_pickup_quote(uuid,uuid,uuid) to service_role;
