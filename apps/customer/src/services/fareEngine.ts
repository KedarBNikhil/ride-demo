export type FareRideType = 'bike' | 'auto';

// Matches the server-side create_routed_ride tariff. Keep this version in
// sync whenever either implementation changes.
export const SOFT_LAUNCH_FARE_RULE_VERSION = 'production-tiered-fare-2026-12-20';

export type FareInput = {
  rideType: FareRideType;
  passengerCount: number;
  tripDistanceMeters: number;
  pickupDistanceMeters?: number | null;
};

export type FareBreakdown = {
  ruleVersion: string;
  rideType: FareRideType;
  passengerCount: number;
  tripDistanceMeters: number;
  pickupDistanceMeters: number | null;
  baseFare: number;
  distanceSurcharge: number;
  pickupSurcharge: number;
  nightSurcharge: number;
  total: number;
};

type FareRule = {
  includedTripMeters: number;
  baseFare: (passengerCount: number) => number;
  distanceBlockMeters: number;
  distanceBlockFare: number;
  pickupFreeMeters: number;
  pickupBlockMeters: number;
  pickupBlockFare: number;
};

const FARE_RULES: Record<FareRideType, FareRule> = {
  auto: {
    includedTripMeters: 2_000,
    baseFare: (passengers) => passengers === 3 ? 49 : 39,
    distanceBlockMeters: 100,
    distanceBlockFare: 1,
    pickupFreeMeters: 600,
    pickupBlockMeters: 100,
    pickupBlockFare: 1,
  },
  bike: {
    includedTripMeters: 2_000,
    baseFare: () => 20,
    distanceBlockMeters: 100,
    distanceBlockFare: 0.8,
    pickupFreeMeters: 500,
    pickupBlockMeters: 100,
    pickupBlockFare: 1,
  },
};

const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const roundFareHalfDown = (value: number) => {
  const cents = Math.round((roundMoney(value) + Number.EPSILON) * 100);
  return Math.floor(cents / 100) + (cents % 100 > 50 ? 1 : 0);
};
/** Apply the same whole-rupee rounding to the amount a customer pays. */
export function calculateOfferCustomerCharge(fare: number, type: 'free_ride' | 'percentage', percentage: number | null, maximumDiscount: number | null): number {
  if (type === 'free_ride') return 0;
  let discount = roundMoney(fare * Number(percentage) / 100);
  if (maximumDiscount != null) discount = Math.min(discount, Number(maximumDiscount));
  let charge = roundFareHalfDown(roundMoney(fare - discount));
  if (maximumDiscount != null) charge = Math.max(charge, Math.ceil(fare - Number(maximumDiscount)));
  return charge;
}
// Nandyal fares use India time regardless of the phone's configured time zone.
export function isNightSurchargeTime(at: Date): boolean {
  const indiaMinutes = Math.floor(at.getTime() / 60000) + 330;
  const minuteOfDay = ((indiaMinutes % 1440) + 1440) % 1440;
  return minuteOfDay >= 22 * 60 || minuteOfDay < 6 * 60;
}
const blocksOver = (distanceMeters: number, includedMeters: number, blockMeters: number) =>
  Math.ceil(Math.max(0, distanceMeters - includedMeters) / blockMeters);

/**
 * Pure, deterministic soft-launch tariff calculator. Inputs are meters so the
 * caller may use today's straight-line provider or a future Google road route.
 */
export function calculateFare(input: FareInput, at: Date = new Date()): FareBreakdown {
  if (!Number.isFinite(input.tripDistanceMeters) || input.tripDistanceMeters < 0) throw new Error('Trip distance must be a non-negative number of meters');
  if (input.pickupDistanceMeters != null && (!Number.isFinite(input.pickupDistanceMeters) || input.pickupDistanceMeters < 0)) throw new Error('Pickup distance must be a non-negative number of meters');
  if (input.rideType === 'auto' && (!Number.isInteger(input.passengerCount) || input.passengerCount < 1 || input.passengerCount > 3)) throw new Error('Auto passenger count must be between 1 and 3');
  if (input.rideType === 'bike' && input.passengerCount !== 1) throw new Error('Bike rides support one passenger');

  const rule = FARE_RULES[input.rideType];
  const baseFare = roundMoney(rule.baseFare(input.passengerCount));
  const distanceBlocks = blocksOver(input.tripDistanceMeters, rule.includedTripMeters, rule.distanceBlockMeters);
  const fullDistanceSurcharge = input.rideType === 'auto'
    ? (Math.min(distanceBlocks, 20) * 70 + Math.max(0, distanceBlocks - 20) * 100) / 100
    : (Math.min(distanceBlocks, 20) * 80 + Math.max(0, distanceBlocks - 20) * 40) / 100;
  const distanceSurcharge = roundMoney(Math.max(0, fullDistanceSurcharge - (input.rideType === 'auto' ? 5 : 2)));
  const pickupSurcharge = input.pickupDistanceMeters == null ? 0 : roundMoney(blocksOver(input.pickupDistanceMeters, rule.pickupFreeMeters, rule.pickupBlockMeters) * rule.pickupBlockFare);
  const bikeBaseDiscount = input.rideType === 'bike' ? Math.max(0, 2 - fullDistanceSurcharge) : 0;
  const normalFare = roundFareHalfDown(baseFare - bikeBaseDiscount + distanceSurcharge + (input.rideType === 'bike' ? 0 : pickupSurcharge));
  const tripTotal = isNightSurchargeTime(at) ? roundFareHalfDown(normalFare * 1.25) : normalFare;
  const total = tripTotal + (input.rideType === 'bike' ? pickupSurcharge : 0);
  return {
    ruleVersion: SOFT_LAUNCH_FARE_RULE_VERSION,
    rideType: input.rideType,
    passengerCount: input.passengerCount,
    tripDistanceMeters: Math.round(input.tripDistanceMeters),
    pickupDistanceMeters: input.pickupDistanceMeters == null ? null : Math.round(input.pickupDistanceMeters),
    baseFare,
    distanceSurcharge,
    pickupSurcharge,
    nightSurcharge: tripTotal - normalFare,
    total,
  };
}
