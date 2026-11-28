// Fsi's cargo (freight) services. Cargo is priced per kilo and moves slower and
// cheaper than express courier. It is not booked through Terminal: customers
// register it on the site, Fsi confirms the weight and takes payment, and the
// status is tracked from a Google Sheet (see netlify/functions/cargo-track.ts).
//
// To change a rate, minimum or fee, edit it here. The Cargo page and the
// server both read these numbers, so nothing else holds cargo prices.

export interface CargoService {
  id: string;
  country: "GB" | "US" | "CA";
  countryLabel: string;
  mode: "doorstep" | "pickup";
  // Where the receiver collects, for pickup services.
  pickupPoint: string | null;
  ratePerKg: number;
  // UK only: items Fsi treats as "exclusive" are charged at this rate instead.
  exclusiveRatePerKg: number | null;
  duration: string;
  // Anything lighter than this is charged as this weight.
  minimumWeightKg: number;
  // Added to the billed weight for the pallet. Zero where it doesn't apply.
  palletKg: number;
  // A flat fee added once per shipment.
  handlingFee: number;
  // A temporary lower rate. It applies until the end of `validUntil`, a date
  // in Lagos time written as YYYY-MM-DD.
  promo: {
    ratePerKg: number;
    exclusiveRatePerKg: number | null;
    validUntil: string;
  } | null;
  // Fish and fish products cannot travel with the rest of the cargo on this
  // service: Fsi books and prices them as a separate shipment.
  fishBookedSeparately: boolean;
  // Pickup services: the receiver pays a clearance fee abroad.
  receiverPaysClearance: boolean;
}

export const CARGO_SERVICES: ReadonlyArray<CargoService> = [
  {
    id: "uk-doorstep",
    country: "GB",
    countryLabel: "United Kingdom",
    mode: "doorstep",
    pickupPoint: null,
    ratePerKg: 8000,
    exclusiveRatePerKg: 9000,
    duration: "8–10 working days",
    minimumWeightKg: 10,
    palletKg: 2,
    handlingFee: 0,
    // Promo: UK general ₦7,800/kg and exclusive ₦8,800/kg until 19 December 2026.
    promo: { ratePerKg: 7800, exclusiveRatePerKg: 8800, validUntil: "2026-12-19" },
    fishBookedSeparately: false,
    receiverPaysClearance: false,
  },
  {
    id: "us-doorstep",
    country: "US",
    countryLabel: "United States",
    mode: "doorstep",
    pickupPoint: null,
    ratePerKg: 14000,
    exclusiveRatePerKg: null,
    duration: "15–20 working days",
    minimumWeightKg: 10,
    palletKg: 0,
    handlingFee: 10000,
    promo: null,
    fishBookedSeparately: true,
    receiverPaysClearance: false,
  },
  {
    id: "us-pickup",
    country: "US",
    countryLabel: "United States",
    mode: "pickup",
    pickupPoint: "Chicago",
    ratePerKg: 6800,
    exclusiveRatePerKg: null,
    duration: "2–3 weeks",
    minimumWeightKg: 15,
    palletKg: 2,
    handlingFee: 0,
    promo: null,
    fishBookedSeparately: false,
    receiverPaysClearance: true,
  },
  {
    id: "ca-doorstep",
    country: "CA",
    countryLabel: "Canada",
    mode: "doorstep",
    pickupPoint: null,
    ratePerKg: 14000,
    exclusiveRatePerKg: null,
    duration: "2–3 weeks",
    minimumWeightKg: 15,
    palletKg: 2,
    handlingFee: 0,
    promo: null,
    fishBookedSeparately: false,
    receiverPaysClearance: false,
  },
  {
    id: "ca-pickup",
    country: "CA",
    countryLabel: "Canada",
    mode: "pickup",
    pickupPoint: "Toronto and St. Catharines",
    ratePerKg: 7500,
    exclusiveRatePerKg: null,
    duration: "2–3 weeks",
    minimumWeightKg: 10,
    palletKg: 2,
    handlingFee: 0,
    promo: null,
    fishBookedSeparately: false,
    receiverPaysClearance: true,
  },
];

export const CARGO_COUNTRIES: ReadonlyArray<{ code: CargoService["country"]; label: string }> = [
  { code: "GB", label: "United Kingdom" },
  { code: "US", label: "United States" },
  { code: "CA", label: "Canada" },
];

export function servicesForCountry(country: string): CargoService[] {
  return CARGO_SERVICES.filter((service) => service.country === country);
}

export function findCargoService(id: string): CargoService | undefined {
  return CARGO_SERVICES.find((service) => service.id === id);
}

export interface CurrentRates {
  ratePerKg: number;
  exclusiveRatePerKg: number | null;
  promoActive: boolean;
  // The regular rates, so the page can show them struck through.
  regularRatePerKg: number;
  regularExclusiveRatePerKg: number | null;
  promoEndsOn: string | null;
}

/** The rates in force right now, with any live promo applied. */
export function currentRates(service: CargoService, now: Date = new Date()): CurrentRates {
  // The promo runs to the end of its last day, Lagos time (UTC+1).
  const promo = service.promo;
  const promoActive =
    promo !== null && now.getTime() <= new Date(`${promo.validUntil}T23:59:59+01:00`).getTime();

  return {
    ratePerKg: promoActive && promo ? promo.ratePerKg : service.ratePerKg,
    exclusiveRatePerKg:
      promoActive && promo ? promo.exclusiveRatePerKg : service.exclusiveRatePerKg,
    promoActive,
    regularRatePerKg: service.ratePerKg,
    regularExclusiveRatePerKg: service.exclusiveRatePerKg,
    promoEndsOn: promoActive && promo ? promo.validUntil : null,
  };
}

export interface CargoQuote {
  billedWeightKg: number;
  ratePerKg: number;
  freightCost: number;
  handlingFee: number;
  total: number;
  promoApplied: boolean;
}

/**
 * The price of a cargo shipment. The billed weight is the actual weight, or the
 * service's minimum if that is higher, plus the pallet allowance. `exclusive`
 * only changes the price where the service has an exclusive rate (UK).
 */
export function quoteCargo(
  service: CargoService,
  weightKg: number,
  exclusive: boolean,
  now: Date = new Date()
): CargoQuote | null {
  if (!Number.isFinite(weightKg) || weightKg <= 0) return null;

  const rates = currentRates(service, now);
  const ratePerKg =
    exclusive && rates.exclusiveRatePerKg !== null
      ? rates.exclusiveRatePerKg
      : rates.ratePerKg;
  const billedWeightKg =
    Math.max(weightKg, service.minimumWeightKg) + service.palletKg;
  const freightCost = Math.round(billedWeightKg * ratePerKg);

  return {
    billedWeightKg,
    ratePerKg,
    freightCost,
    handlingFee: service.handlingFee,
    total: freightCost + service.handlingFee,
    promoApplied: rates.promoActive,
  };
}

// Statuses Fsi sets in the tracking Sheet, in order. A status that is not in
// this list is still shown to the customer as text, just not on the timeline.
// "Ready for pickup" is the pickup-service twin of "With delivery partner".
export const CARGO_STATUSES: ReadonlyArray<{ label: string; aliases: string[] }> = [
  { label: "Registered", aliases: [] },
  { label: "Received at our hub", aliases: ["received"] },
  { label: "Dispatched", aliases: [] },
  { label: "In transit", aliases: [] },
  { label: "Arrived at destination", aliases: ["arrived"] },
  { label: "With delivery partner", aliases: ["ready for pickup", "out for delivery"] },
  { label: "Delivered", aliases: [] },
];

export function cargoStageIndex(status: string): number {
  const wanted = status.trim().toLowerCase();
  return CARGO_STATUSES.findIndex(
    (stage) =>
      stage.label.toLowerCase() === wanted || stage.aliases.includes(wanted)
  );
}

// Words that suggest fish or a fish product, used only to show the customer a
// warning where fish must be booked separately. "fish" also matches stockfish,
// catfish and crayfish: Fsi would rather the customer double-check.
export const FISH_PATTERN = /fish|titus|mackerel|panla|tilapia|croaker|sardine/i;

export function mentionsFish(description: string): boolean {
  return FISH_PATTERN.test(description);
}

export const CARGO_TRACKING_PATTERN = /^FSI-CG-[A-Z2-9]{6}$/;
