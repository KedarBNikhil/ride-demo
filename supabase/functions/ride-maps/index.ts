import { pickupChargeForQuote } from './pickupCharge.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { finishGoogleRoutesCall, GoogleRoutesDailyCapError, reserveGoogleRoutesCall } from '../_shared/googleRoutesDailyCap.ts';
import { currentPhoneSession } from '../_shared/currentPhoneSession.ts';

type Coordinate = { latitude: number; longitude: number };
type Route = { distanceMeters: number; durationSeconds: number; encodedPolyline: string };

const url = Deno.env.get('SUPABASE_URL')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const googleKey = Deno.env.get('GOOGLE_ROUTING_API_KEY');
const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
const jsonHeaders = { 'Content-Type': 'application/json' };

function response(data: unknown, status = 200) {
  return Response.json({ data }, { status, headers: jsonHeaders });
}

function fail(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers: jsonHeaders });
}

function coordinate(value: unknown): Coordinate | null {
  if (!value || typeof value !== 'object') return null;
  const point = value as Record<string, unknown>;
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    ? { latitude, longitude }
    : null;
}

function durationSeconds(value: unknown) {
  const match = typeof value === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(value) : null;
  return match ? Math.max(1, Math.round(Number(match[1]))) : 0;
}

function straightLineDistanceMeters(origin: Coordinate, destination: Coordinate) {
  const radians = Math.PI / 180;
  const latitudeDelta = (destination.latitude - origin.latitude) * radians;
  const longitudeDelta = (destination.longitude - origin.longitude) * radians;
  const latitude1 = origin.latitude * radians;
  const latitude2 = destination.latitude * radians;
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function reservePlacesCall(callKind: string) {
  const { data, error } = await admin.rpc('reserve_google_places_call', { p_call_kind: callKind });
  if (error?.message.includes('GOOGLE_PLACES_DAILY_CAP_REACHED')) throw new Error('Daily Google Places request limit reached. Try again tomorrow.');
  if (error || typeof data !== 'string') throw error ?? new Error('Unable to reserve Google Places call');
  return data;
}

async function finishPlacesCall(callId: string, succeeded: boolean, httpStatus?: number, errorCode?: string) {
  await admin.rpc('finish_google_places_call', { p_call_id: callId, p_succeeded: succeeded, p_http_status: httpStatus ?? null, p_error_code: errorCode ?? null });
}

async function googleJson(endpoint: string, init: RequestInit) {
  if (!googleKey) throw new Error('Google routing is not configured');
  const request = await fetch(endpoint, { ...init, headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': googleKey, ...(init.headers ?? {}) } });
  const body = await request.json().catch(() => ({}));
  if (!request.ok) {
    console.error(`[ride-maps] Google request failed (${request.status}) ${endpoint}`, JSON.stringify(body));
    throw Object.assign(new Error((body as { error?: { message?: string } }).error?.message ?? 'Google Maps request failed'), { httpStatus: request.status });
  }
  return body as Record<string, unknown>;
}

async function computeRoute(origin: Coordinate, destination: Coordinate, routeKind: 'initial_trip' | 'captain_to_pickup' | 'manual_refresh'): Promise<{ route: Route; callId: string }> {
  // Google Routes may omit `routes` altogether when both coordinates represent
  // the same physical location. That is a valid pickup state, not a failed
  // route. Handle it before reserving a billable route request.
  if (routeKind === 'captain_to_pickup' && straightLineDistanceMeters(origin, destination) <= 15) {
    return { route: { distanceMeters: 0, durationSeconds: 0, encodedPolyline: 'AT_PICKUP' }, callId: '' };
  }
  const callId = await reserveGoogleRoutesCall(null, routeKind);
  try {
    const body = await googleJson('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST', headers: { 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline' },
      body: JSON.stringify({ origin: { location: { latLng: origin } }, destination: { location: { latLng: destination } }, travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', computeAlternativeRoutes: false, languageCode: 'en-IN', units: 'METRIC' }),
    });
    const item = (body.routes as Array<Record<string, unknown>> | undefined)?.[0];
    const route = { distanceMeters: Number(item?.distanceMeters), durationSeconds: durationSeconds(item?.duration), encodedPolyline: String((item?.polyline as Record<string, unknown> | undefined)?.encodedPolyline ?? '') };
    // Routes reports a zero-distance leg without duration or polyline when the
    // Captain is already at the Customer's pickup. Preserve that fact with an
    // explicit sentinel, but only for a genuinely co-located pair of points.
    if (routeKind === 'captain_to_pickup' && route.distanceMeters === 0 && straightLineDistanceMeters(origin, destination) <= 15) {
      await finishGoogleRoutesCall(callId, true, 200);
      return { route: { distanceMeters: 0, durationSeconds: 0, encodedPolyline: 'AT_PICKUP' }, callId };
    }
    if (!Number.isInteger(route.distanceMeters) || route.distanceMeters < 1 || route.durationSeconds < 1 || !route.encodedPolyline) throw new Error('Google returned an incomplete route');
    await finishGoogleRoutesCall(callId, true, 200);
    return { route, callId };
  } catch (error) {
    await finishGoogleRoutesCall(callId, false, Number((error as { httpStatus?: number }).httpStatus) || undefined, (error as Error).message).catch(() => undefined);
    throw error;
  }
}

type SuggestionRouteDestination = { id: string; placeId?: string; coordinate?: Coordinate };

async function computeSuggestionRouteDistances(origin: Coordinate, destinations: SuggestionRouteDestination[]) {
  // A matrix is one network request, but its billable unit is a route element.
  // Reserve one slot per suggested destination so the existing daily guard
  // remains a conservative financial boundary.
  const callIds: string[] = [];
  try {
    for (const _destination of destinations) callIds.push(await reserveGoogleRoutesCall(null, 'manual_refresh'));
    const payload = await googleJson('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
      method: 'POST', headers: { 'X-Goog-FieldMask': 'destinationIndex,status,condition,distanceMeters' },
      body: JSON.stringify({
        origins: [{ waypoint: { location: { latLng: origin } } }],
        destinations: destinations.map((destination) => ({ waypoint: destination.placeId ? { placeId: destination.placeId } : { location: { latLng: destination.coordinate } } })),
        travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', languageCode: 'en-IN', units: 'METRIC',
      }),
    });
    const elements = Array.isArray(payload) ? payload : [];
    const byIndex = new Map<number, number>();
    for (const element of elements) {
      if (!element || typeof element !== 'object') continue;
      const item = element as Record<string, unknown>;
      const index = Number(item.destinationIndex);
      const distanceMeters = Number(item.distanceMeters);
      if (Number.isInteger(index) && index >= 0 && Number.isFinite(distanceMeters) && distanceMeters > 0) byIndex.set(index, distanceMeters);
    }
    await Promise.all(callIds.map((callId) => finishGoogleRoutesCall(callId, true, 200)));
    return destinations.flatMap((destination, index) => {
      const distanceMeters = byIndex.get(index);
      return distanceMeters ? [{ id: destination.id, distanceMeters }] : [];
    });
  } catch (error) {
    await Promise.all(callIds.map((callId) => finishGoogleRoutesCall(callId, false, Number((error as { httpStatus?: number }).httpStatus) || undefined, (error as Error).message).catch(() => undefined)));
    throw error;
  }
}

async function placeCall<T>(kind: string, work: () => Promise<T>) {
  const callId = await reservePlacesCall(kind);
  try {
    const value = await work();
    await finishPlacesCall(callId, true, 200);
    return value;
  } catch (error) {
    await finishPlacesCall(callId, false, Number((error as { httpStatus?: number }).httpStatus) || undefined, (error as Error).message).catch(() => undefined);
    throw error;
  }
}

async function requirePilotIdentity(userId: string, appVariant: 'customer' | 'captain') {
  const { error } = await admin.rpc('assert_pilot_identity_for_user', { p_user_id: userId, p_app_variant: appVariant });
  if (error) throw new Error(error.message);
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return fail('Method not allowed', 405);
  const authorization = request.headers.get('Authorization');
  const token = authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return fail('Authentication required', 401);
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData.user) return fail('Authentication required', 401);
  if (!await currentPhoneSession(admin, token, userData.user.id)) return fail('SESSION_REPLACED', 401);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const action = body?.action;
  if (typeof action !== 'string') return fail('Action is required');

  try {
    await requirePilotIdentity(userData.user.id, ['accept_offer', 'preview_captain_pickup', 'check_near_completion'].includes(action) ? 'captain' : 'customer');
    if (action === 'autocomplete') {
      const input = String(body?.input ?? '').trim();
      if (input.length < 3 || input.length > 160) return response([]);
      const requestedLanguage = String(body?.languageCode ?? '');
      const languageCode = ['en', 'en-IN', 'te'].includes(requestedLanguage) ? requestedLanguage : undefined;
      const payload = await placeCall('autocomplete', async () => await googleJson('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST', headers: { 'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text' },
        body: JSON.stringify({ input, sessionToken: String(body?.sessionToken ?? '').slice(0, 128), includedRegionCodes: ['in'], locationBias: { circle: { center: { latitude: 15.4889, longitude: 78.4836 }, radius: 25000 } }, ...(languageCode ? { languageCode } : {}) }),
      }));
      const suggestions = (payload.suggestions as Array<Record<string, unknown>> | undefined) ?? [];
      return response(suggestions.flatMap((item) => {
        const prediction = item.placePrediction as Record<string, unknown> | undefined;
        const placeId = prediction?.placeId;
        const text = (prediction?.text as Record<string, unknown> | undefined)?.text;
        return typeof placeId === 'string' && typeof text === 'string' ? [{ placeId, text }] : [];
      }));
    }

    if (action === 'suggestion_route_distances') {
      const origin = coordinate(body?.origin);
      const rawCandidates = Array.isArray(body?.candidates) ? body.candidates.slice(0, 5) : [];
      const candidates = rawCandidates.flatMap((candidate): SuggestionRouteDestination[] => {
        if (!candidate || typeof candidate !== 'object') return [];
        const item = candidate as Record<string, unknown>;
        const id = String(item.id ?? '');
        const placeId = String(item.placeId ?? '');
        const destination = coordinate(item.coordinate);
        if (!/^[A-Za-z0-9:_-]{1,160}$/.test(id)) return [];
        if (/^[-_A-Za-z0-9]+$/.test(placeId)) return [{ id, placeId }];
        return destination ? [{ id, coordinate: destination }] : [];
      });
      if (!origin || candidates.length === 0) return fail('Valid pickup and destination suggestions are required');
      return response(await computeSuggestionRouteDistances(origin, candidates));
    }

    if (action === 'nearby_places') {
      const center = coordinate(body?.coordinate);
      if (!center) return fail('Valid location is required');
      const languageCode = body?.languageCode === 'te' ? 'te' : 'en';
      const payload = await placeCall('nearby_places', () => googleJson('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST', headers: { 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location' },
        body: JSON.stringify({ locationRestriction: { circle: { center, radius: 150 } }, maxResultCount: 10, rankPreference: 'DISTANCE', languageCode }),
      }));
      const places = Array.isArray(payload.places) ? payload.places : [];
      return response(places.flatMap((item) => {
        const place = item as Record<string, unknown>;
        const point = coordinate(place.location);
        const name = (place.displayName as Record<string, unknown> | undefined)?.text;
        if (!point || typeof name !== 'string' || typeof place.id !== 'string') return [];
        return [{ id: place.id, name, address: typeof place.formattedAddress === 'string' ? place.formattedAddress : name, coordinate: point }];
      }));
    }

    if (action === 'place_details') {
      const placeId = String(body?.placeId ?? '');
      if (!/^[-_A-Za-z0-9]+$/.test(placeId)) return fail('Invalid place');
      const payload = await placeCall('place_details', async () => await googleJson(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(String(body?.sessionToken ?? '').slice(0, 128))}`, { method: 'GET', headers: { 'X-Goog-FieldMask': 'formattedAddress,location' } }));
      const point = coordinate(payload.location);
      const address = typeof payload.formattedAddress === 'string' ? payload.formattedAddress : '';
      if (!point || !address) throw new Error('Google returned an incomplete place');
      return response({ address, coordinate: point });
    }

    if (action === 'geocode' || action === 'reverse_geocode') {
      const isReverse = action === 'reverse_geocode';
      const point = coordinate(body?.coordinate);
      const address = String(body?.address ?? '').trim();
      if ((isReverse && !point) || (!isReverse && (address.length < 3 || address.length > 280))) return fail('Invalid location');
      const params = new URLSearchParams(isReverse ? { latlng: `${point!.latitude},${point!.longitude}`, key: googleKey ?? '' } : { address, components: 'country:IN', region: 'in', key: googleKey ?? '' });
      const payload = await placeCall(isReverse ? 'reverse_geocode' : 'geocode', async () => await googleJson(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { method: 'GET' }));
      const results = (payload.results as Array<Record<string, unknown>> | undefined) ?? [];
      // Never fall back to a landmark for a reverse lookup. A nearby hospital
      // is not a valid substitute for the customer's current street address.
      const result = isReverse ? results.find((candidate) => {
        const types = Array.isArray(candidate.types) ? candidate.types.filter((type): type is string => typeof type === 'string') : [];
        return types.some((type) => ['street_address', 'route', 'neighborhood', 'sublocality', 'sublocality_level_1'].includes(type));
      }) : results[0];
      const resolvedAddress = typeof result?.formatted_address === 'string' ? result.formatted_address : '';
      const resolvedPoint = coordinate((result?.geometry as Record<string, unknown> | undefined)?.location);
      if (!resolvedAddress || (!isReverse && !resolvedPoint)) throw new Error('No address was found');
      return response(isReverse ? { address: resolvedAddress } : { address: resolvedAddress, coordinate: resolvedPoint });
    }

    if (action === 'create_routed_ride') {
      const draft = body?.draft as Record<string, unknown> | undefined;
      const pickup = coordinate(draft?.pickupCoordinate);
      const drop = coordinate(draft?.dropCoordinate);
      const kind = String(draft?.kind ?? '');
      const passengerCount = Number(draft?.passengerCount);
      const pickupAddress = String(draft?.pickup ?? '').trim();
      const dropAddress = String(draft?.drop ?? '').trim();
      const quoteId = String((draft?.routeQuote as Record<string, unknown> | undefined)?.id ?? '');
      if (!pickup || !drop || !['bike', 'auto'].includes(kind) || !Number.isInteger(passengerCount) || !/^[0-9a-f-]{36}$/i.test(quoteId)) return fail('A current road route is required before booking');
      const offerAssignmentId = draft?.offerAssignmentId;
      if (offerAssignmentId != null && (typeof offerAssignmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(offerAssignmentId))) return fail('Invalid offer');
      const args = { p_quote_id: quoteId, p_customer_id: userData.user.id, p_ride_type: kind, p_pickup_address: pickupAddress, p_drop_address: dropAddress, p_passenger_count: passengerCount };
      const deviceId = typeof body?.deviceId === 'string' ? body.deviceId : null;
      const { data: rideId, error } = await admin.rpc('consume_google_route_quote_for_device', {
        ...args, p_assignment_id: offerAssignmentId ?? null, p_device_id: deviceId,
      });
      if (error || typeof rideId !== 'string') throw error ?? new Error('Ride request was not created');
      return response({ rideId });
    }

    if (action === 'preview_trip_route') {
      const pickup = coordinate(body?.pickup);
      const drop = coordinate(body?.drop);
      if (!pickup || !drop) return fail('Valid pickup and destination are required');
      const { data: existing, error: existingError } = await admin.rpc('find_google_route_quote', { p_customer_id: userData.user.id, p_pickup_latitude: pickup.latitude, p_pickup_longitude: pickup.longitude, p_drop_latitude: drop.latitude, p_drop_longitude: drop.longitude }).maybeSingle();
      if (existingError) throw existingError;
      // PostgREST can represent a no-row composite RPC result as an empty
      // object/array. Only reuse a record that is demonstrably a saved quote;
      // otherwise compute and persist a fresh Google route.
      if (existing && typeof existing === 'object' && !Array.isArray(existing) && typeof (existing as Record<string, unknown>).id === 'string') {
        const quote = existing as Record<string, unknown>;
        return response({ id: quote.id, distanceMeters: Number(quote.distance_meters), durationSeconds: Number(quote.duration_seconds), encodedPolyline: quote.encoded_polyline });
      }
      const { route, callId } = await computeRoute(pickup, drop, 'initial_trip');
      const { data: quote, error } = await admin.from('google_route_quotes').insert({ customer_id: userData.user.id, pickup_latitude: pickup.latitude, pickup_longitude: pickup.longitude, drop_latitude: drop.latitude, drop_longitude: drop.longitude, distance_meters: route.distanceMeters, duration_seconds: route.durationSeconds, encoded_polyline: route.encodedPolyline, routes_call_id: callId }).select('id').single();
      if (error || !quote) throw error ?? new Error('Route quote was not saved');
      return response({ id: quote.id, ...route });
    }

    if (action === 'check_near_completion') {
      const { data: activeRide, error: activeRideError } = await admin
        .from('rides')
        .select('id, captain_latitude, captain_longitude, drop_latitude, drop_longitude')
        .eq('captain_id', userData.user.id)
        .eq('status', 'in_progress')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (activeRideError) throw activeRideError;
      const origin = coordinate({ latitude: activeRide?.captain_latitude, longitude: activeRide?.captain_longitude });
      const destination = coordinate({ latitude: activeRide?.drop_latitude, longitude: activeRide?.drop_longitude });
      if (!activeRide || !origin || !destination) return response({ offerId: null, remainingDistanceMeters: null });
      const { route, callId } = await computeRoute(origin, destination, 'manual_refresh');
      if (callId) await admin.from('google_routes_call_log').update({ ride_id: activeRide.id }).eq('id', callId);
      if (route.distanceMeters > 500) return response({ offerId: null, remainingDistanceMeters: route.distanceMeters });
      const { data: offerId, error: offerError } = await admin.rpc('offer_near_completion_ride', {
        p_captain_id: userData.user.id,
        p_remaining_distance_meters: route.distanceMeters,
      });
      if (offerError) throw offerError;
      return response({ offerId: offerId ?? null, remainingDistanceMeters: route.distanceMeters });
    }

    if (action === 'accept_offer' || action === 'preview_captain_pickup') {
      const offerId = String(body?.offerId ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(offerId)) return fail('Invalid offer');
      const { data: offer, error: offerError } = await admin
        .from('ride_offers')
        .select('ride_id, status, expires_at, rides!inner(pickup_latitude, pickup_longitude, status, captain_id, ride_type, pricing_rule_version, estimated_fare)')
        .eq('id', offerId)
        .eq('captain_id', userData.user.id)
        .maybeSingle();
      if (offerError) throw offerError;
      if (!offer) return fail('Offer is no longer available', 409);
      if (offer.status !== 'offered' || new Date(offer.expires_at).getTime() <= Date.now()) {
        const staleRide = offer.rides as { status?: string; captain_id?: string | null } | null;
        if (offer.status === 'cancelled' && staleRide?.status === 'accepted' && staleRide.captain_id && staleRide.captain_id !== userData.user.id) {
          return fail('RIDE_ALREADY_ACCEPTED_BY_ANOTHER_CAPTAIN', 409);
        }
        return fail('Offer is no longer available', 409);
      }
      const pickup = coordinate({ latitude: offer?.rides?.pickup_latitude, longitude: offer?.rides?.pickup_longitude });
      const { data: activeRide, error: activeRideError } = await admin
        .from('rides')
        .select('captain_latitude, captain_longitude')
        .eq('captain_id', userData.user.id)
        .eq('status', 'in_progress')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const { data: availability, error: availabilityError } = await admin.from('captain_availability').select('latitude, longitude').eq('captain_id', userData.user.id).single();
      const captain = coordinate({ latitude: activeRide?.captain_latitude ?? availability?.latitude, longitude: activeRide?.captain_longitude ?? availability?.longitude });
      if (!pickup || activeRideError || availabilityError || !captain) throw new Error('Offer or captain location is no longer available');

      // Route computation is deliberately before the atomic claim. A Maps
      // failure therefore leaves the ride searching rather than accepted with
      // an unverified pickup surcharge.
      let route: Route;
      let callId = '';
      if (action === 'preview_captain_pickup') {
        ({ route, callId } = await computeRoute(captain, pickup, 'captain_to_pickup'));
        const ride = offer.rides as unknown as { ride_type: string; pricing_rule_version: string; estimated_fare: number };
        const pickupCharge = pickupChargeForQuote(ride.ride_type, ride.pricing_rule_version, route.distanceMeters, new URL(url).hostname === 'wgvzmgyyoboyxdusoent.supabase.co');
        const { data: quote, error: quoteError } = await admin.from('captain_offer_pickup_quotes').insert({
          offer_id: offerId, captain_id: userData.user.id, distance_meters: route.distanceMeters,
          duration_seconds: route.durationSeconds, encoded_polyline: route.encodedPolyline,
          trip_fare: ride.estimated_fare, pickup_charge: pickupCharge,
        }).select('id').single();
        if (quoteError || !quote) throw quoteError ?? new Error('Pickup quote could not be saved');
        if (callId) await admin.from('google_routes_call_log').update({ ride_id: offer.ride_id }).eq('id', callId);
        return response({ quoteId: quote.id, pickupCharge, tripFare: Number(ride.estimated_fare), total: Number(ride.estimated_fare) + pickupCharge, distanceMeters: route.distanceMeters });
      }
      const quoteId = typeof body?.pickupQuoteId === 'string' ? body.pickupQuoteId : null;
      let ride: unknown;
      let acceptanceError: { message: string } | null;
      if (quoteId) {
        ({ data: ride, error: acceptanceError } = await admin.rpc('accept_ride_offer_with_saved_pickup_quote', {
          p_offer_id: offerId, p_captain_id: userData.user.id, p_quote_id: quoteId,
        }));
      } else {
        ({ route, callId } = await computeRoute(captain, pickup, 'captain_to_pickup'));
        ({ data: ride, error: acceptanceError } = await admin.rpc('accept_ride_offer_with_pickup_route', {
          p_offer_id: offerId, p_captain_id: userData.user.id,
          p_pickup_distance_meters: route.distanceMeters, p_duration_seconds: route.durationSeconds,
          p_encoded_polyline: route.encodedPolyline,
        }));
      }
      if (acceptanceError && /Offer is no longer available|Ride was already accepted or cancelled/i.test(acceptanceError.message)) {
        return fail(acceptanceError.message, 409);
      }
      if (acceptanceError || !ride) throw acceptanceError ?? new Error('Ride offer could not be accepted');
      if (callId) await admin.from('google_routes_call_log').update({ ride_id: (ride as Record<string, unknown>).id }).eq('id', callId);
      return response({ ride });
    }

    return fail('Unsupported action');
  } catch (error) {
    const message = error instanceof GoogleRoutesDailyCapError ? error.message : error instanceof Error ? error.message : 'Google Maps request failed';
    return fail(message, message.includes('Daily Google') ? 429 : 502);
  }
});
