// Paystack and Terminal each have a test world and a live world. Mixing them
// is dangerous in both directions: live Paystack with the Terminal sandbox
// takes real money for a booking that never happens, and test Paystack with
// live Terminal gives free bookings that spend Fsi's wallet. Refuse both.

import { TERMINAL_V1_BASE } from "./terminal";

export function paystackIsLive(secretKey: string): boolean {
  return secretKey.startsWith("sk_live_");
}

export function terminalIsLive(): boolean {
  return !TERMINAL_V1_BASE.toLowerCase().includes("sandbox");
}

/** A description of the problem if Paystack and Terminal are in different modes. */
export function modeMismatch(paystackSecretKey: string): string | null {
  const paystackLive = paystackIsLive(paystackSecretKey);
  const terminalLive = terminalIsLive();
  if (paystackLive === terminalLive) return null;
  return paystackLive
    ? "Paystack is LIVE but Terminal is on the sandbox"
    : "Paystack is in TEST mode but Terminal is LIVE";
}

/**
 * A flat naira price for every courier, for testing payments (TEST_FLAT_PRICE).
 * It also switches the margin guard off, so it is only honoured when Paystack
 * is in TEST mode and Terminal is on the SANDBOX. On a live setup it is ignored
 * and an error is logged, so it can never put ₦1,000 prices on the real site.
 */
export function testFlatPrice(): number | null {
  const raw = process.env.TEST_FLAT_PRICE;
  if (!raw) return null;

  const price = Number(raw);
  if (!Number.isInteger(price) || price < 100 || price > 100_000) {
    console.error("TEST_FLAT_PRICE is ignored: it must be a whole number of naira from 100 to 100000.");
    return null;
  }
  const paystackKey = process.env.PAYSTACK_SECRET_KEY ?? "";
  if (terminalIsLive() || paystackIsLive(paystackKey) || !paystackKey.startsWith("sk_test_")) {
    console.error("TEST_FLAT_PRICE is ignored: it only works with a Paystack TEST key and the Terminal SANDBOX.");
    return null;
  }
  console.warn(`TEST_FLAT_PRICE is ON: every courier is priced at ₦${price} and the margin guard is off.`);
  return price;
}
