// Match the pickup pricing rules in accept_ride_offer_with_pickup_route.
export function pickupChargeForQuote(rideType: string, pricingRule: string, distanceMeters: number, isProduction = false): number {
  if (isProduction) {
    const increment = rideType === 'bike' ? 250 : rideType === 'auto' ? 200 : null;
    return increment ? Math.ceil(Math.max(0, distanceMeters - 500) / increment) : 0;
  }
  const bikeRules = ['prod-bike-20-2026-12-20', 'prod-bike-tiered-2026-12-20', 'prod-bike-launch-offer-v1', 'staging-bike-20-2026-12-20', 'staging-bike-tiered-2026-12-20', 'staging-bike-distance-reduction-2026-12-20'];
  const autoRules = ['staging-auto-30-2026-12-20', 'staging-auto-tiered-2026-12-20', 'staging-auto-distance-reduction-2026-12-20'];
  const increment = rideType === 'bike' && bikeRules.includes(pricingRule) ? 100
    : rideType === 'auto' && autoRules.includes(pricingRule) ? 50 : null;
  return increment ? Math.ceil(Math.max(0, distanceMeters - 500) / increment) : 0;
}
