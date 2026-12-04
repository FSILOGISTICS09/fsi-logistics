// Cargo orders: checking what a customer sent, and what happens after they have
// paid. Cargo is not booked through Terminal, so once the payment is confirmed
// the only job is to tell Fsi, who add the tracking code to the tracking Sheet.
//
// As with courier bookings, the browser (cargo-confirm) and Paystack's webhook
// can both report the same payment, so a record per payment makes sure Fsi is
// told once.

import { randomInt } from "node:crypto";
import type { Store } from "@netlify/blobs";
import { findCargoService, quoteCargo, type CargoQuote, type CargoService } from "../../src/data/cargo";
import { WRONG_WEIGHT_PENALTY_PERCENT, wrongWeightPenalty } from "../../src/data/brand";
import { cleanText, EMAIL_PATTERN } from "./terminal";
import { sendAlert } from "./alerts";
import { PaymentRejected } from "./booking";
import type { PaystackTransaction } from "./paystack";

const MAX_WEIGHT_KG = 2000;
// No 0, 1, I or O: they look alike when a code is read out or typed.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CARGO_REFERENCE = /^CGO-[A-Z0-9]{6,14}-[A-Z0-9]{6,14}$/;
const TRACKING_CODE = /^FSI-CG-[A-Z2-9]{6}$/;
const STALE_CLAIM_MS = 90 * 1000;

export function generateTrackingCode(): string {
  let suffix = "";
  for (let index = 0; index < 6; index += 1) {
    suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return `FSI-CG-${suffix}`;
}

export interface Person {
  name: string;
  address: string;
  phone: string;
  email: string;
}

export interface CargoOrder {
  serviceId: string;
  weightKg: number;
  exclusive: boolean;
  sender: Person;
  receiver: Person;
  description: string;
  packages: number;
}

function readPerson(raw: unknown): Person | null {
  const source = (raw ?? {}) as Record<string, unknown>;
  const name = cleanText(source.name, 100);
  const address = cleanText(source.address, 300);
  const phone = cleanText(source.phone, 30);
  const email = cleanText(source.email, 120);
  if (!name || !address || !phone || !email || !EMAIL_PATTERN.test(email)) return null;
  return { name, address, phone, email };
}

export type ReadOrder =
  | { ok: true; order: CargoOrder; service: CargoService; quote: CargoQuote }
  | { ok: false; error: string };

/** Checks what the browser sent and works the price out again on the server. */
export function readCargoOrder(payload: Record<string, unknown>): ReadOrder {
  const service = findCargoService(String(payload.serviceId ?? ""));
  const weightKg = Number(payload.weightKg);
  const exclusive = payload.exclusive === true;
  const sender = readPerson(payload.sender);
  const receiver = readPerson(payload.receiver);
  const cargo = (payload.cargo ?? {}) as Record<string, unknown>;
  const description = cleanText(cargo.description, 300);
  const packages = Number(cargo.packages);

  if (!service || !Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
    return { ok: false, error: "Please choose a service and enter a valid weight" };
  }
  if (!sender || !receiver) {
    return { ok: false, error: "Please fill in every sender and receiver detail, with valid emails" };
  }
  if (!description || !Number.isInteger(packages) || packages < 1 || packages > 500) {
    return { ok: false, error: "Please describe the cargo and enter the number of packages" };
  }
  if (exclusive && service.exclusiveRatePerKg === null) {
    return { ok: false, error: "Exclusive items are only accepted on the UK service" };
  }
  if (service.fishBookedSeparately && payload.confirmsNoFish !== true) {
    return {
      ok: false,
      error: "Fish and fish products can't travel with other items on this service. Please message us on WhatsApp to book them separately.",
    };
  }

  const quote = quoteCargo(service, weightKg, exclusive);
  if (!quote) return { ok: false, error: "Please enter a valid weight" };

  return {
    ok: true,
    service,
    quote,
    order: { serviceId: service.id, weightKg, exclusive, sender, receiver, description, packages },
  };
}

type CargoRecord =
  | { state: "processing"; at: number }
  | { state: "done" }
  // The customer has paid but Fsi's email did not go out. Fsi is alerted, and
  // the next report of this payment tries the email again.
  | { state: "unnotified"; at: number };

export type CargoResult =
  | { status: "paid"; trackingCode: string }
  | { status: "processing" };

function readPaidCargo(transaction: PaystackTransaction) {
  const meta = transaction.metadata ?? {};
  if (meta.kind !== "cargo") throw new PaymentRejected("Not a cargo payment");
  if (transaction.status !== "success") throw new PaymentRejected("Payment is not successful");
  if (transaction.currency !== "NGN") throw new PaymentRejected("Payment is not in naira");

  const total = Number(meta.quote_total);
  if (!Number.isInteger(total) || total <= 0 || transaction.amount !== total * 100) {
    throw new PaymentRejected("Paid amount does not match the quoted price");
  }
  const trackingCode = cleanText(meta.tracking_code, 20);
  if (!trackingCode || !TRACKING_CODE.test(trackingCode)) {
    throw new PaymentRejected("Payment has no valid tracking code");
  }
  const order = meta.order as CargoOrder | undefined;
  const service = order ? findCargoService(order.serviceId) : undefined;
  if (!order || !service) throw new PaymentRejected("Payment has no cargo order attached");

  return { total, trackingCode, order, service };
}

async function notifyFsiOfCargo(
  reference: string,
  paid: ReturnType<typeof readPaidCargo>,
  transaction: PaystackTransaction
): Promise<boolean> {
  const endpoint = process.env.CARGO_NOTIFICATION_URL || process.env.BOOKING_NOTIFICATION_URL;
  if (!endpoint) {
    console.error("CARGO_NOTIFICATION_URL is not set: cannot tell Fsi about a paid cargo order");
    return false;
  }

  const { order, service, trackingCode, total } = paid;
  const meta = transaction.metadata ?? {};
  const destination = `${service.countryLabel} (${
    service.mode === "doorstep" ? "doorstep" : `pickup from ${service.pickupPoint}`
  })`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        _subject: `PAID cargo ${trackingCode}: ₦${total.toLocaleString("en-NG")}`,
        payment: "PAID in full on the declared weight",
        paystack_reference: reference,
        amount_paid: `₦${total.toLocaleString("en-NG")}`,
        tracking_code: trackingCode,
        service: destination,
        exclusive_items: order.exclusive ? "Yes" : "No",
        weight_declared_kg: order.weightKg,
        weight_billed_kg: meta.weight_billed_kg ?? "",
        cargo_description: order.description,
        packages: order.packages,
        sender_name: order.sender.name,
        sender_address: order.sender.address,
        sender_phone: order.sender.phone,
        sender_email: order.sender.email,
        receiver_name: order.receiver.name,
        receiver_address: order.receiver.address,
        receiver_phone: order.receiver.phone,
        receiver_email: order.receiver.email,
        next_step: `Add ${trackingCode} to the tracking Sheet with status "Registered". Check the real weight when the cargo reaches the office. If the declared weight is wrong, cancel and refund the payment in Paystack less ${WRONG_WEIGHT_PENALTY_PERCENT}% (₦${wrongWeightPenalty(total).toLocaleString("en-NG")}), and ask the customer to register again.`,
      }),
    });
    if (!response.ok) {
      console.error(`Cargo notification rejected (${response.status}) for ${trackingCode}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Cargo notification failed:", err);
    return false;
  }
}

/**
 * Handles a cargo payment Paystack says succeeded. Safe to call repeatedly for
 * the same payment. Throws PaymentRejected if it is not a valid cargo payment.
 */
export async function fulfilPaidCargo(
  reference: string,
  transaction: PaystackTransaction,
  store: Store
): Promise<CargoResult> {
  const paid = readPaidCargo(transaction);
  const key = `cargo-${reference}`;

  const claimed = await store.setJSON(key, { state: "processing", at: Date.now() } satisfies CargoRecord, {
    onlyIfNew: true,
  });

  if (!claimed.modified) {
    const existing = await store.getWithMetadata(key, { type: "json" });
    const record = existing?.data as CargoRecord | undefined;
    if (record?.state === "done") return { status: "paid", trackingCode: paid.trackingCode };

    const waiting =
      record?.state === "processing" && Date.now() - record.at <= STALE_CLAIM_MS;
    if (waiting || !existing) return { status: "processing" };

    // A crashed attempt, or one whose email failed: try again, one at a time.
    const takeover = await store.setJSON(key, { state: "processing", at: Date.now() } satisfies CargoRecord, {
      onlyIfMatch: existing.etag,
    });
    if (!takeover.modified) return { status: "processing" };
  }

  const notified = await notifyFsiOfCargo(reference, paid, transaction);
  if (!notified) {
    await store.setJSON(key, { state: "unnotified", at: Date.now() } satisfies CargoRecord);
    await sendAlert(
      `cargo-${reference}`,
      "PAID CARGO: could not email the details",
      [
        `A customer paid ₦${paid.total.toLocaleString("en-NG")} for cargo ${paid.trackingCode}, but the details email to Fsi failed.`,
        `Paystack reference: ${reference}`,
        `Sender: ${paid.order.sender.name}, ${paid.order.sender.phone}, ${paid.order.sender.email}`,
        "Look the payment up in the Paystack dashboard and add the tracking code to the Sheet.",
      ].join("\n")
    );
    return { status: "paid", trackingCode: paid.trackingCode };
  }

  await store.setJSON(key, { state: "done" } satisfies CargoRecord);
  return { status: "paid", trackingCode: paid.trackingCode };
}
