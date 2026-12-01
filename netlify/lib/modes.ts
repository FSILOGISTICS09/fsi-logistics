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
