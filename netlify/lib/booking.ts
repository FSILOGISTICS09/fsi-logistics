// What happens after a customer has paid: check the payment is genuine and for
// the right amount, then book the shipment on Terminal exactly once.
//
// Two things can trigger this for the same payment: the customer's browser
// (book-confirm) and Paystack's webhook (paystack-webhook). A record per
// payment reference in Netlify Blobs makes sure only one of them books it.
//
// If the customer has paid but Terminal can't book (for example an empty
// wallet), the payment is HELD: nothing is refunded automatically, Fsi is
// alerted straight away and rebooks or refunds by hand.

import type { Store } from "@netlify/blobs";
import {
  TERMINAL_V1_BASE,
  cleanText,
  isTimeoutError,
  terminalFetch,
} from "./terminal";
import { sendAlert } from "./alerts";
import type { PaystackTransaction } from "./paystack";

const SHIPMENT_ID = /^SH-[A-Z0-9]{6,32}$/i;
const RATE_ID = /^[A-Za-z0-9_-]{6,64}$/;
const CARRIER_SLUG = /^[a-z0-9_-]{1,40}$/i;
// A booking claimed but not finished after this long is treated as crashed.
const STALE_CLAIM_MS = 90 * 1000;

export class PaymentRejected extends Error {}

interface PaidJob {
  shipmentId: string;
  rateId: string;
  carrierSlug: string | null;
  dropoffRequired: boolean;
  amountNaira: number;
  // What Terminal charges Fsi for this booking, when known.
  terminalCost: number | null;
  customerName: string;
  customerPhone: string;
  recipientName: string;
  recipientLocation: string;
}

type BookingRecord =
  | { state: "processing"; at: number }
  | {
      state: "booked";
      shipmentId: string;
      trackingNumber: string | null;
      carrierName: string | null;
      status: string | null;
    }
  | { state: "held"; reason: string; at?: number };

export type FulfilResult =
  | {
      status: "booked";
      shipmentId: string;
      trackingNumber: string | null;
      carrierName: string | null;
      shipmentStatus: string | null;
    }
  | { status: "processing" }
  | { status: "held" };

/** Reads and checks a successful Paystack payment that this site started. */
function readPaidJob(transaction: PaystackTransaction): PaidJob {
  const meta = transaction.metadata ?? {};

  if (transaction.status !== "success") {
    throw new PaymentRejected("Payment is not successful");
  }
  if (transaction.currency !== "NGN") {
    throw new PaymentRejected("Payment is not in naira");
  }

  const amountNaira = Number(meta.quote_amount);
  if (
    !Number.isInteger(amountNaira) ||
    amountNaira <= 0 ||
    transaction.amount !== amountNaira * 100
  ) {
    throw new PaymentRejected("Paid amount does not match the quoted price");
  }

  const shipmentId = cleanText(meta.shipment_id, 40);
  const rateId = cleanText(meta.rate_id, 64);
  const carrierSlug = cleanText(meta.carrier_slug, 40) ?? null;
  if (
    !shipmentId ||
    !rateId ||
    !SHIPMENT_ID.test(shipmentId) ||
    !RATE_ID.test(rateId) ||
    (carrierSlug && !CARRIER_SLUG.test(carrierSlug))
  ) {
    throw new PaymentRejected("Payment has no valid shipment attached");
  }

  return {
    shipmentId,
    rateId,
    carrierSlug,
    dropoffRequired: meta.dropoff_required === true,
    amountNaira,
    terminalCost: Number.isFinite(Number(meta.terminal_cost)) && Number(meta.terminal_cost) > 0 ? Number(meta.terminal_cost) : null,
    customerName: cleanText(meta.customer_name) ?? "Not provided",
    customerPhone: cleanText(meta.customer_phone, 30) ?? "Not provided",
    recipientName: cleanText(meta.recipient_name, 100) ?? "Not provided",
    recipientLocation: cleanText(meta.recipient_location, 120) ?? "",
  };
}

type PickupOutcome =
  | {
      ok: true;
      trackingNumber: string | null;
      carrierName: string | null;
      status: string | null;
      reason?: undefined;
    }
  | { ok: false; reason: string };

async function arrangeTerminalPickup(job: PaidJob): Promise<PickupOutcome> {
  const secretKey = process.env.TERMINAL_SECRET_KEY;
  if (!secretKey) return { ok: false, reason: "Terminal key is not configured" };

  const authHeaders = {
    Authorization: `Bearer ${secretKey}`,
    "Content-Type": "application/json",
  };

  try {
    let dropoffId: string | undefined;

    // If this rate needs a drop-off, resolve one on Fsi's Lagos side. The
    // customer never sees or picks it.
    if (job.dropoffRequired && job.carrierSlug) {
      const dropoffRes = await terminalFetch(
        `${TERMINAL_V1_BASE}/carriers/locations/drop-off?country=NG&state=Lagos&carrier=${encodeURIComponent(
          job.carrierSlug
        )}`,
        { headers: authHeaders }
      );
      if (dropoffRes.ok) {
        const dropoffData = await dropoffRes.json();
        dropoffId = dropoffData?.data?.[0]?.dropoff_id;
      }
    }

    const arrangeRes = await terminalFetch(`${TERMINAL_V1_BASE}/shipments/pickup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        shipment_id: job.shipmentId,
        rate_id: job.rateId,
        duty_payer: "sender",
        ...(dropoffId ? { dropoff_id: dropoffId } : {}),
      }),
    });

    if (!arrangeRes.ok) {
      const body = await arrangeRes.json().catch(() => ({}));
      return {
        ok: false,
        reason: `Terminal refused the booking (${arrangeRes.status}): ${String(body?.message ?? "no message")}`,
      };
    }

    const shipment = (await arrangeRes.json())?.data ?? {};
    return {
      ok: true,
      trackingNumber: shipment?.extras?.tracking_number || null,
      carrierName: shipment?.metadata?.selected_rate?.carrier_name || null,
      status: shipment?.status ?? null,
    };
  } catch (err) {
    // A timeout is ambiguous: Terminal may have booked it. Say so.
    return {
      ok: false,
      reason: isTimeoutError(err)
        ? "Terminal timed out. The shipment MAY have been booked: check Terminal before rebooking."
        : `Terminal could not be reached: ${err instanceof Error ? err.message : "unknown error"}`,
    };
  }
}

async function notifyFsiOfBooking(job: PaidJob, reference: string, outcome: Extract<PickupOutcome, { ok: true }>) {
  const endpoint = process.env.BOOKING_NOTIFICATION_URL;
  if (!endpoint) {
    console.warn(
      `Booking ${job.shipmentId} made but no notification sent: BOOKING_NOTIFICATION_URL is not set.`
    );
    return;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        _subject: `New shipment booked: ${job.shipmentId}`,
        shipment_id: job.shipmentId,
        tracking_number: outcome.trackingNumber || "Not yet available",
        paystack_reference: reference,
        customer_name: job.customerName,
        customer_phone: job.customerPhone,
        recipient: job.recipientName,
        destination: job.recipientLocation,
        carrier: outcome.carrierName || "Unknown",
        total_paid: `₦${job.amountNaira.toLocaleString("en-NG")}`,
      }),
    });
    if (!response.ok) {
      console.error(`Booking notification rejected (${response.status}) for ${job.shipmentId}`);
    }
  } catch (err) {
    // A failed notification must never undo the booking.
    console.error("Fsi booking notification failed:", err);
  }
}

/**
 * Books a paid shipment exactly once. Safe to call repeatedly for the same
 * payment (the browser and the webhook both do).
 * Throws PaymentRejected if the payment is not a valid one for this site.
 */
export async function fulfilPaidBooking(
  reference: string,
  transaction: PaystackTransaction,
  store: Store
): Promise<FulfilResult> {
  const job = readPaidJob(transaction);

  const claimed = await store.setJSON(
    reference,
    { state: "processing", at: Date.now() } satisfies BookingRecord,
    { onlyIfNew: true }
  );

  if (!claimed.modified) {
    const existing = await store.getWithMetadata(reference, { type: "json" });
    const record = existing?.data as BookingRecord | undefined;

    if (record?.state === "booked") {
      return {
        status: "booked",
        shipmentId: record.shipmentId,
        trackingNumber: record.trackingNumber,
        carrierName: record.carrierName,
        shipmentStatus: record.status,
      };
    }
    if (record?.state === "held") return { status: "held" };

    // Someone else is booking it right now, unless that attempt crashed.
    const stale = !record || Date.now() - record.at > STALE_CLAIM_MS;
    if (!stale || !existing) return { status: "processing" };

    const takeover = await store.setJSON(
      reference,
      { state: "processing", at: Date.now() } satisfies BookingRecord,
      { onlyIfMatch: existing.etag }
    );
    if (!takeover.modified) return { status: "processing" };
  }

  const outcome = await arrangeTerminalPickup(job);

  if (!outcome.ok) {
    await store.setJSON(reference, { state: "held", reason: outcome.reason, at: Date.now() } satisfies BookingRecord);
    console.error(`Paid booking held for ${reference}: ${outcome.reason}`);
    await sendAlert(
      `held-${reference}`,
      "PAID BUT NOT BOOKED: action needed within 30 to 60 minutes",
      [
        `A customer has paid ₦${job.amountNaira.toLocaleString("en-NG")} but the shipment is not booked yet.`,
        `Paystack reference: ${reference}`,
        `Customer: ${job.customerName}, ${job.customerPhone}`,
        `Recipient: ${job.recipientName}, ${job.recipientLocation}`,
        `Terminal shipment: ${job.shipmentId}`,
        job.terminalCost
          ? `Terminal will charge about ₦${job.terminalCost.toLocaleString("en-NG")} from the wallet for this shipment.`
          : "Terminal's charge for this shipment is not known: check it in the Terminal dashboard.",
        `Reason: ${outcome.reason}`,
        "",
        "If the reason is an empty or low wallet: top up the Terminal wallet, then complete the booking here:",
        retryPageUrl(reference),
        "(You will be asked for the admin key.)",
        "",
        "If the reason is anything else, or the booking cannot be completed: contact the customer on WhatsApp and refund the payment in the Paystack dashboard.",
        "Do this soon: Terminal's price and the shipment draft may not stay valid for long.",
      ].join("\n")
    );
    return { status: "held" };
  }

  await store.setJSON(reference, {
    state: "booked",
    shipmentId: job.shipmentId,
    trackingNumber: outcome.trackingNumber,
    carrierName: outcome.carrierName,
    status: outcome.status,
  } satisfies BookingRecord);

  await notifyFsiOfBooking(job, reference, outcome);

  return {
    status: "booked",
    shipmentId: job.shipmentId,
    trackingNumber: outcome.trackingNumber,
    carrierName: outcome.carrierName,
    shipmentStatus: outcome.status,
  };
}


/** Where Fsi completes a held booking. */
export function retryPageUrl(reference: string): string {
  const base = (process.env.URL || "https://fsilogistics.org").replace(/\/$/, "");
  return `${base}/.netlify/functions/retry-booking?reference=${encodeURIComponent(reference)}`;
}

export interface HeldBooking {
  reference: string;
  reason: string;
  since: number | null;
}

/** Every payment currently held, oldest first. */
export async function listHeldBookings(store: Store): Promise<HeldBooking[]> {
  const { blobs } = await store.list({ prefix: "FSI-" });
  const held: HeldBooking[] = [];
  for (const blob of blobs) {
    const record = (await store.get(blob.key, { type: "json" }).catch(() => null)) as BookingRecord | null;
    if (record?.state === "held") {
      held.push({ reference: blob.key, reason: record.reason, since: record.at ?? null });
    }
  }
  return held.sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
}

export type RetryResult =
  | { status: "booked"; trackingNumber: string | null; carrierName: string | null; alreadyBooked: boolean }
  | { status: "failed"; reason: string }
  | { status: "busy" }
  | { status: "not-held"; detail: string };

/**
 * Completes a booking that was held, after Fsi has topped up the Terminal
 * wallet. Safe to run twice: it takes the same one-at-a-time claim as a normal
 * booking, and it asks Terminal whether the shipment is already booked first,
 * so a timeout that secretly succeeded can never be booked a second time.
 */
export async function retryHeldBooking(
  reference: string,
  transaction: PaystackTransaction,
  store: Store
): Promise<RetryResult> {
  const job = readPaidJob(transaction);

  const existing = await store.getWithMetadata(reference, { type: "json" });
  const record = existing?.data as BookingRecord | undefined;
  if (!existing || !record) return { status: "not-held", detail: "No booking record exists for this payment." };
  if (record.state === "booked") {
    return { status: "booked", trackingNumber: record.trackingNumber, carrierName: record.carrierName, alreadyBooked: true };
  }
  if (record.state === "processing") return { status: "busy" };

  const claim = await store.setJSON(
    reference,
    { state: "processing", at: Date.now() } satisfies BookingRecord,
    { onlyIfMatch: existing.etag }
  );
  if (!claim.modified) return { status: "busy" };

  const terminalKey = process.env.TERMINAL_SECRET_KEY;
  if (terminalKey) {
    try {
      const res = await terminalFetch(
        `${TERMINAL_V1_BASE}/shipments/${encodeURIComponent(job.shipmentId)}`,
        { headers: { Authorization: `Bearer ${terminalKey}` } }
      );
      const body = await res.json().catch(() => ({}));
      const status = typeof body?.data?.status === "string" ? body.data.status.toLowerCase() : "";
      if (res.ok && status && status !== "draft") {
        const shipment = body.data;
        const booked = {
          state: "booked",
          shipmentId: job.shipmentId,
          trackingNumber: shipment?.extras?.tracking_number || null,
          carrierName: shipment?.metadata?.selected_rate?.carrier_name || null,
          status: shipment.status ?? null,
        } as const;
        await store.setJSON(reference, booked satisfies BookingRecord);
        return { status: "booked", trackingNumber: booked.trackingNumber, carrierName: booked.carrierName, alreadyBooked: true };
      }
    } catch {
      // Could not check: fall through. A timeout on the real booking below is reported as ambiguous.
    }
  }

  const outcome = await arrangeTerminalPickup(job);
  if (!outcome.ok) {
    await store.setJSON(reference, { state: "held", reason: outcome.reason, at: Date.now() } satisfies BookingRecord);
    return { status: "failed", reason: outcome.reason };
  }

  await store.setJSON(reference, {
    state: "booked",
    shipmentId: job.shipmentId,
    trackingNumber: outcome.trackingNumber,
    carrierName: outcome.carrierName,
    status: outcome.status,
  } satisfies BookingRecord);
  await notifyFsiOfBooking(job, reference, outcome);
  return { status: "booked", trackingNumber: outcome.trackingNumber, carrierName: outcome.carrierName, alreadyBooked: false };
}
