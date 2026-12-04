// A signed quote: proof that this price was worked out by our server for this
// shipment and courier. The browser carries it from "pick a courier" to
// "pay", so it can never change the price or the shipment it applies to.
// The signing secret lives only in the server's environment.

import { createHmac, timingSafeEqual } from "node:crypto";

const QUOTE_LIFETIME_SECONDS = 30 * 60;

export interface QuotePayload {
  shipmentId: string;
  rateId: string;
  carrierSlug: string | null;
  dropoffRequired: boolean;
  // Naira, the price Fsi charges
  amount: number;
  cardId: string;
  // True when Terminal says this courier needs the sender's address verified
  // with a NIN before it can be booked (DHL, at the time of writing).
  requiresSenderVerification?: boolean;
  // Terminal's id for the sender (pickup) address on this shipment, which is the
  // address a NIN gets verified against.
  senderAddressId?: string;
  // What Terminal charges Fsi for this courier, in naira (for Fsi's alert email).
  terminalCost?: number;
  // Expiry, in seconds since 1970.
  expires: number;
}

function sign(encodedPayload: string, secret: string) {
  return createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

export function quoteSigningSecret(): string | null {
  const secret = process.env.QUOTE_SIGNING_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}

export function signQuote(
  fields: Omit<QuotePayload, "expires">,
  secret: string
): string {
  const payload: QuotePayload = {
    ...fields,
    expires: Math.floor(Date.now() / 1000) + QUOTE_LIFETIME_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url"
  );
  return `${encodedPayload}.${sign(encodedPayload, secret)}`;
}

/** The quote's contents, or null if it is forged, malformed or expired. */
export function verifyQuote(
  token: unknown,
  secret: string
): QuotePayload | null {
  if (typeof token !== "string" || token.length > 2000) return null;
  const [encodedPayload, signature, ...rest] = token.split(".");
  if (!encodedPayload || !signature || rest.length > 0) return null;

  const expected = Buffer.from(sign(encodedPayload, secret));
  const received = Buffer.from(signature);
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as QuotePayload;
    if (
      (payload.senderAddressId !== undefined &&
        typeof payload.senderAddressId !== "string") ||
      (payload.terminalCost !== undefined &&
        typeof payload.terminalCost !== "number") ||
      typeof payload.shipmentId !== "string" ||
      typeof payload.rateId !== "string" ||
      typeof payload.amount !== "number" ||
      !Number.isInteger(payload.amount) ||
      payload.amount <= 0 ||
      typeof payload.expires !== "number" ||
      payload.expires < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
