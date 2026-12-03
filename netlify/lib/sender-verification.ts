// Some couriers (DHL, at the time of writing) only book a shipment whose sender
// address is verified with a NIN. Fsi is the sender for those: the shipment's
// sender address is set to Fsi's verified identity (VERIFIED_SENDER, the CEO)
// and verified with the SENDER_NIN environment variable.
//
// This runs when the customer starts paying (paystack-init), so a courier that
// can't be verified is refused before any money is taken, and nothing is spent
// on verification for quotes that never reach payment. Success is remembered per
// shipment, because Terminal does not allow a verified address to be changed or
// verified a second time.
//
// The NIN is never logged, stored or sent anywhere except Terminal.

import { HUB_ADDRESS, VERIFIED_SENDER } from "../../src/data/brand";
import { toInternationalPhone } from "../../src/utils/phone";
import { openBookingStore } from "./booking-store";
import { hubEmail } from "./hub";
import { TERMINAL_V1_BASE, isTimeoutError, terminalFetch } from "./terminal";

const ADDRESS_ID = /^AD-[A-Za-z0-9]{4,40}$/;

export type SenderResult = { ok: true; reason?: undefined } | { ok: false; reason: string };

export async function ensureVerifiedSender(options: {
  event: unknown;
  shipmentId: string;
  senderAddressId?: string;
  customerPhone: string;
}): Promise<SenderResult> {
  const nin = (process.env.SENDER_NIN ?? "").replace(/\s+/g, "");
  if (!/^\d{11}$/.test(nin)) {
    return { ok: false, reason: "SENDER_NIN is not set (it must be an 11-digit NIN)." };
  }
  const terminalKey = process.env.TERMINAL_SECRET_KEY;
  if (!terminalKey) return { ok: false, reason: "Terminal key is not configured." };

  const store = openBookingStore(options.event);
  const doneKey = `sender-verified-${options.shipmentId}`;
  if (await store.getWithMetadata(doneKey, { type: "json" })) return { ok: true };

  const authHeaders = {
    Authorization: `Bearer ${terminalKey}`,
    "Content-Type": "application/json",
  };

  // Every attempt costs Fsi NGN 390, so cap how many can be started a day.
  // The cap protects the wallet float from a bot hammering the pay button.
  if (!(await reserveNinCheck(store))) {
    return { ok: false, reason: "The daily limit for sender checks was reached (each one costs money). Raise NIN_DAILY_LIMIT if this is real traffic." };
  }

  try {
    // Which address is the sender on this shipment?
    let addressId = options.senderAddressId;
    if (!addressId || !ADDRESS_ID.test(addressId)) {
      const shipmentRes = await terminalFetch(
        `${TERMINAL_V1_BASE}/shipments/${encodeURIComponent(options.shipmentId)}`,
        { headers: authHeaders }
      );
      const shipmentBody = await shipmentRes.json().catch(() => ({}));
      const found = shipmentBody?.data?.address_from?.address_id;
      addressId = typeof found === "string" && ADDRESS_ID.test(found) ? found : undefined;
    }
    if (!addressId) return { ok: false, reason: "Could not find the sender address on the shipment." };

    // 1. Put Fsi's verified identity on the sender address. The hub address and
    //    email stay Fsi's own; the customer's phone stays so the courier can
    //    reach them.
    const updateRes = await terminalFetch(
      `${TERMINAL_V1_BASE}/addresses/${encodeURIComponent(addressId)}`,
      {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          ...HUB_ADDRESS,
          email: hubEmail(),
          first_name: VERIFIED_SENDER.first_name,
          last_name: VERIFIED_SENDER.last_name,
          name: `${VERIFIED_SENDER.first_name} ${VERIFIED_SENDER.last_name}`,
          phone: toInternationalPhone(options.customerPhone, HUB_ADDRESS.country),
        }),
      }
    );
    if (!updateRes.ok) {
      const body = await updateRes.json().catch(() => ({}));
      return {
        ok: false,
        reason: `Terminal would not update the sender address (${updateRes.status}): ${String(body?.message ?? "no message")}`,
      };
    }

    // 2. Verify it with the NIN.
    const verifyRes = await terminalFetch(
      `${TERMINAL_V1_BASE}/addresses/${encodeURIComponent(addressId)}/verify-nin`,
      { method: "POST", headers: authHeaders, body: JSON.stringify({ nin }) }
    );
    const verifyBody = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || verifyBody?.data?.verified !== true) {
      return {
        ok: false,
        reason: `NIN verification failed (${verifyRes.status}): ${String(verifyBody?.message ?? "no message")}`,
      };
    }

    await store.setJSON(doneKey, { at: Date.now(), addressId });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: isTimeoutError(err)
        ? "Terminal timed out while verifying the sender."
        : `Terminal could not be reached while verifying the sender: ${err instanceof Error ? err.message : "unknown error"}`,
    };
  }
}


const NIN_DAILY_LIMIT_DEFAULT = 40;

/** Counts one NIN check against today's limit. False when the limit is used up. */
async function reserveNinCheck(store: ReturnType<typeof openBookingStore>): Promise<boolean> {
  const limit = Number(process.env.NIN_DAILY_LIMIT) > 0 ? Number(process.env.NIN_DAILY_LIMIT) : NIN_DAILY_LIMIT_DEFAULT;
  const key = `nin-checks-${new Date().toISOString().slice(0, 10)}`;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await store.getWithMetadata(key, { type: "json" });
    const used = Number((current?.data as { count?: number } | undefined)?.count ?? 0);
    if (used >= limit) return false;

    const written = await store.setJSON(
      key,
      { count: used + 1 },
      current ? { onlyIfMatch: current.etag } : { onlyIfNew: true }
    );
    if (written.modified) return true;
  }
  // Could not settle the count after several tries (heavy traffic): allow it.
  return true;
}
