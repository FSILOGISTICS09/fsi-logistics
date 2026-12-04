// Fsi's own rate cards. These are all-in doorstep prices in naira (Fsi's margin
// is already included), so the site adds no fee on top of them.
//
// Each card is a list of [upToKg, price] steps. A parcel is charged at the first
// step whose weight is at or above the parcel's weight (so 2.2kg on a card with
// steps at 2 and 2.5 pays the 2.5kg price). Weights above the last step use the
// card's `perKg` bands, if it has any; cards without them stop at 20kg and are
// not offered for heavier parcels.
//
// To change a price, edit it here. Nothing else in the site holds prices.

export type CardRegion = "GB" | "US_CA";

interface PerKgBand {
  fromKg: number;
  toKg: number;
  pricePerKg: number;
}

export interface RateCard {
  id: string;
  carrier: "ups" | "fedex" | "dhl" | "aramex";
  label: string;
  region: CardRegion;
  deliveryTime: string | null;
  // Which Terminal rate books this card. `terminalSlug` is Terminal's own
  // carrier_slug. When Terminal returns several rates for that slug, "cheapest"
  // takes the lowest-priced one and "fastest" the quickest (the dearer one).
  terminalSlug: string;
  terminalTier: "cheapest" | "fastest";
  steps: ReadonlyArray<readonly [number, number]>;
  perKg?: ReadonlyArray<PerKgBand>;
}

const UPS_UK: RateCard["steps"] = [
  [2, 76400],
  [2.5, 86400],
  [3, 94000],
  [3.5, 101500],
  [4, 114000],
  [4.5, 121500],
  [5, 129000],
  [6, 143400],
  [7, 162800],
  [8, 177200],
  [9, 191600],
  [10, 206000],
  [11, 225200],
  [12, 239400],
  [13, 253600],
  [14, 267800],
  [15, 287000],
  [16, 301200],
  [17, 315400],
  [18, 329600],
  [19, 343800],
  [20, 358000],
];

const UPS_US_CA: RateCard["steps"] = [
  [2, 86500],
  [2.5, 97600],
  [3, 106700],
  [3.5, 115700],
  [4, 129800],
  [4.5, 138900],
  [5, 148000],
  [6, 166100],
  [7, 189300],
  [8, 207500],
  [9, 225600],
  [10, 243800],
  [11, 265400],
  [12, 282000],
  [13, 298000],
  [14, 315300],
  [15, 336900],
  [16, 353400],
  [17, 369800],
  [18, 386200],
  [19, 402600],
  [20, 419000],
];

const FEDEX_US_CA: RateCard["steps"] = [
  [2, 86100],
  [3, 105000],
  [4, 128900],
  [5, 148000],
  [6, 167100],
  [7, 191100],
  [8, 210200],
  [9, 229300],
  [10, 248350],
  [11, 265400],
  [12, 287000],
  [13, 303600],
  [14, 320100],
  [15, 341700],
  [16, 358300],
  [17, 374900],
  [18, 391400],
  [19, 408000],
  [20, 424600],
];

const FEDEX_UK: RateCard["steps"] = [
  [2, 73000],
  [3, 89200],
  [4, 109600],
  [5, 124900],
  [6, 139800],
  [7, 159700],
  [8, 174500],
  [9, 189400],
  [10, 204300],
  [11, 222600],
  [12, 236200],
  [13, 249800],
  [14, 263300],
  [15, 281900],
  [16, 295500],
  [17, 309100],
  [18, 322700],
  [19, 336200],
  [20, 349800],
];

const FEDEX_PRIORITY_US: RateCard["steps"] = [
  [2, 96000],
  [3, 117200],
  [4, 142200],
  [5, 162200],
  [6, 182100],
  [7, 207100],
  [8, 227100],
  [9, 248000],
  [10, 267000],
  [11, 291000],
  [12, 310000],
  [13, 329000],
  [14, 348000],
  [15, 372000],
  [16, 391000],
  [17, 410000],
  [18, 429000],
  [19, 448000],
  [20, 467000],
];

const FEDEX_PRIORITY_UK: RateCard["steps"] = [
  [2, 75000],
  [2.5, 85000],
  [3, 93000],
  [3.5, 101000],
  [4, 115000],
  [5, 131000],
  [6, 146000],
  [7, 167000],
  [8, 182000],
  [9, 198000],
  [10, 213000],
  [11, 234000],
  [12, 250000],
  [13, 265000],
  [14, 281000],
  [15, 302000],
  [16, 318000],
  [17, 333000],
  [18, 349000],
  [19, 365000],
  [20, 381000],
];

const DHL_UK: RateCard["steps"] = [
  [2, 75500],
  [2.5, 95900],
  [3, 100100],
  [3.5, 107700],
  [4, 115100],
  [4.5, 121000],
  [5, 127300],
  [6, 150000],
  [7, 175000],
  [8, 199000],
  [9, 220500],
  [10, 240500],
  [11, 270500],
  [12, 289700],
  [13, 306500],
  [14, 328200],
  [15, 355500],
  [16, 377000],
  [17, 396000],
  [18, 415000],
  [19, 435400],
  [20, 453600],
];

const DHL_US_CA: RateCard["steps"] = [
  [2, 94000],
  [2.5, 122000],
  [3, 136000],
  [3.5, 147000],
  [4, 168000],
  [4.5, 182000],
  [5, 190000],
  [6, 218000],
  [7, 250000],
  [8, 278000],
  [9, 306000],
  [10, 331500],
  [11, 366000],
  [12, 382500],
  [13, 406000],
  [14, 426000],
  [15, 461000],
  [16, 483000],
  [17, 504000],
  [18, 526000],
  [19, 548000],
  [20, 574000],
];

const ARAMEX_UK: RateCard["steps"] = [
  [2, 59500],
  [2.5, 66200],
  [3, 71300],
  [3.5, 78500],
  [4, 88400],
  [4.5, 95800],
  [5, 103500],
  [6, 119300],
  [7, 139000],
  [8, 162500],
  [9, 182500],
  [10, 205600],
  [11, 227800],
  [12, 248700],
  [13, 268900],
  [14, 289800],
  [15, 315000],
  [16, 335600],
  [17, 356700],
  [18, 379400],
  [19, 398600],
  [20, 415600],
];

export const RATE_CARDS: ReadonlyArray<RateCard> = [
  {
    id: "ups-gb",
    carrier: "ups",
    terminalSlug: "ups",
    terminalTier: "cheapest",
    label: "UPS",
    region: "GB",
    deliveryTime: "8 working days",
    steps: UPS_UK,
  },
  {
    id: "ups-us-ca",
    carrier: "ups",
    terminalSlug: "ups",
    terminalTier: "cheapest",
    label: "UPS",
    region: "US_CA",
    deliveryTime: "8 working days",
    steps: UPS_US_CA,
  },
  {
    id: "fedex-gb",
    carrier: "fedex",
    terminalSlug: "fedex",
    terminalTier: "cheapest",
    label: "FedEx",
    region: "GB",
    deliveryTime: null,
    steps: FEDEX_UK,
    perKg: [
      { fromKg: 21, toKg: 30, pricePerKg: 15300 },
      { fromKg: 31, toKg: 40, pricePerKg: 14300 },
      { fromKg: 41, toKg: 60, pricePerKg: 13000 },
      { fromKg: 61, toKg: 100, pricePerKg: 12000 },
    ],
  },
  {
    id: "fedex-us-ca",
    carrier: "fedex",
    terminalSlug: "fedex",
    terminalTier: "cheapest",
    label: "FedEx",
    region: "US_CA",
    deliveryTime: null,
    steps: FEDEX_US_CA,
    perKg: [
      { fromKg: 21, toKg: 30, pricePerKg: 19500 },
      { fromKg: 31, toKg: 40, pricePerKg: 18200 },
      { fromKg: 41, toKg: 60, pricePerKg: 16900 },
      { fromKg: 61, toKg: 100, pricePerKg: 15000 },
    ],
  },
  {
    id: "fedex-priority-gb",
    carrier: "fedex",
    terminalSlug: "fedex",
    terminalTier: "fastest",
    label: "FedEx Priority",
    region: "GB",
    deliveryTime: "4–6 working days",
    steps: FEDEX_PRIORITY_UK,
  },
  {
    id: "fedex-priority-us-ca",
    carrier: "fedex",
    terminalSlug: "fedex",
    terminalTier: "fastest",
    label: "FedEx Priority",
    region: "US_CA",
    deliveryTime: "4–6 working days",
    steps: FEDEX_PRIORITY_US,
  },
  {
    id: "dhl-gb",
    carrier: "dhl",
    terminalSlug: "dhl-ng",
    terminalTier: "cheapest",
    label: "DHL",
    region: "GB",
    deliveryTime: null,
    steps: DHL_UK,
    perKg: [
      { fromKg: 21, toKg: 25, pricePerKg: 25000 },
      { fromKg: 26, toKg: 30, pricePerKg: 27000 },
    ],
  },
  {
    id: "dhl-us-ca",
    carrier: "dhl",
    terminalSlug: "terminal-express",
    terminalTier: "cheapest",
    label: "DHL",
    region: "US_CA",
    deliveryTime: null,
    steps: DHL_US_CA,
    perKg: [
      { fromKg: 21, toKg: 25, pricePerKg: 28500 },
      { fromKg: 26, toKg: 30, pricePerKg: 30000 },
    ],
  },
  {
    id: "aramex-gb",
    carrier: "aramex",
    terminalSlug: "aramex",
    terminalTier: "cheapest",
    label: "Aramex",
    region: "GB",
    deliveryTime: "4–6 working days",
    steps: ARAMEX_UK,
  },
];

/** Countries that have rate cards. Everything else is quoted by Fsi on WhatsApp. */
export const CARD_COUNTRY_REGION: Record<string, CardRegion> = {
  GB: "GB",
  US: "US_CA",
  CA: "US_CA",
};

export function regionForCountry(countryCode: string): CardRegion | null {
  return CARD_COUNTRY_REGION[countryCode.trim().toUpperCase()] ?? null;
}

/** The price of one card for a parcel weight, or null if the card doesn't cover it. */
export function priceOnCard(card: RateCard, weightKg: number): number | null {
  if (!Number.isFinite(weightKg) || weightKg <= 0) return null;

  const lastStep = card.steps[card.steps.length - 1];
  if (weightKg <= lastStep[0]) {
    const step = card.steps.find(([upToKg]) => weightKg <= upToKg);
    return step ? step[1] : null;
  }

  // Per-kg bands charge the whole parcel at the band's rate, rounded up to a
  // whole kilo. Fsi's cards don't say this explicitly: confirm with Fsi.
  const billedKg = Math.ceil(weightKg);
  const band = card.perKg?.find(
    ({ fromKg, toKg }) => billedKg >= fromKg && billedKg <= toKg
  );
  return band ? billedKg * band.pricePerKg : null;
}

export interface CardQuote {
  cardId: string;
  carrier: RateCard["carrier"];
  label: string;
  deliveryTime: string | null;
  terminalSlug: string;
  terminalTier: RateCard["terminalTier"];
  price: number;
}

/** Every card that covers this country and weight, cheapest first. */
export function quotesFor(countryCode: string, weightKg: number): CardQuote[] {
  const region = regionForCountry(countryCode);
  if (!region) return [];

  return RATE_CARDS.filter((card) => card.region === region)
    .map((card) => {
      const price = priceOnCard(card, weightKg);
      return price === null
        ? null
        : {
            cardId: card.id,
            carrier: card.carrier,
            label: card.label,
            deliveryTime: card.deliveryTime,
            terminalSlug: card.terminalSlug,
            terminalTier: card.terminalTier,
            price,
          };
    })
    .filter((quote): quote is CardQuote => quote !== null)
    .sort((a, b) => a.price - b.price);
}

// Catches a bad edit straight away (in the browser console and in the Netlify
// function logs) instead of quietly charging customers the wrong price.
function assertRateCardsValid() {
  for (const card of RATE_CARDS) {
    let previousKg = 0;
    let previousPrice = 0;
    for (const [upToKg, price] of card.steps) {
      if (!(upToKg > previousKg) || !(price > previousPrice)) {
        throw new Error(
          `Rate card "${card.id}" is out of order at ${upToKg}kg: weights and prices must both go up.`
        );
      }
      previousKg = upToKg;
      previousPrice = price;
    }
    for (const band of card.perKg ?? []) {
      if (band.fromKg <= previousKg) {
        throw new Error(
          `Rate card "${card.id}" has a per-kg band at ${band.fromKg}kg that overlaps the weights before it.`
        );
      }
      if (!(band.pricePerKg > 0) || band.toKg < band.fromKg) {
        throw new Error(
          `Rate card "${card.id}" has an invalid per-kg band at ${band.fromKg}kg.`
        );
      }
      previousKg = band.toKg;
    }
  }
}

assertRateCardsValid();
