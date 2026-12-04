// Paystack tells us about payments here, so a booking still completes if the
// customer pays and then closes the page.
//
// A webhook's contents are never trusted. After the signature check, the
// payment is looked up again with Paystack's API before anything is booked, and
// the booking itself is guarded against running twice (lib/booking.ts).
//
// Signatures: Paystack's newer "Paystack-Signature" header (needs
// PAYSTACK_WEBHOOK_SECRET, the whsec_ signing secret) and the older
// "X-Paystack-Signature" header (an HMAC of the raw body with the secret key)
// are both accepted.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Handler } from "@netlify/functions";
import { jsonResponse } from "../lib/terminal";
import { paystackSecretKey, verifyTransaction } from "../lib/paystack";
import { PaymentRejected, fulfilPaidBooking } from "../lib/booking";
import { openBookingStore } from "../lib/booking-store";
import { fulfilPaidCargo } from "../lib/cargo";

const TIMESTAMP_TOLERANCE_SECONDS = 300;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function hmacSha512Hex(key: string, text: string): string {
  return createHmac("sha512", key).update(text).digest("hex");
}

function validNewSignature(rawBody: string, header: string, signingSecret: string): boolean {
  // Expected shape: "t=<timestamp>,v1=<key id>:<signature>[,v1=...]".
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name === "t") timestamp = value;
    if (name === "v1") signatures.push(value.slice(value.lastIndexOf(":") + 1));
  }

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return false;
  const timestampSeconds = seconds > 1e12 ? seconds / 1000 : seconds;
  if (Math.abs(Date.now() / 1000 - timestampSeconds) > TIMESTAMP_TOLERANCE_SECONDS) return false;

  const expected = hmacSha512Hex(signingSecret, `${timestamp}.${rawBody}`);
  return signatures.some((signature) => safeEqual(expected, signature));
}

function validSignature(rawBody: string, headers: Record<string, string | undefined>, secretKey: string): boolean {
  const signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const newHeader = headers["paystack-signature"];
  if (newHeader && signingSecret && validNewSignature(rawBody, newHeader, signingSecret)) {
    return true;
  }

  const legacyHeader = headers["x-paystack-signature"];
  return !!legacyHeader && safeEqual(hmacSha512Hex(secretKey, rawBody), legacyHeader);
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const secretKey = paystackSecretKey();
  if (!secretKey) {
    console.error("Paystack webhook received but PAYSTACK_SECRET_KEY is not set");
    return jsonResponse(500, { error: "Not configured" });
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body ?? "", "base64").toString("utf8")
    : (event.body ?? "");

  if (!validSignature(rawBody, event.headers, secretKey)) {
    console.warn("Paystack webhook rejected: bad signature");
    return jsonResponse(401, { error: "Invalid signature" });
  }

  let webhook: { event?: string; data?: { reference?: string } };
  try {
    webhook = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, { error: "Invalid body" });
  }

  // Only successful charges start a booking. Everything else is acknowledged
  // so Paystack stops retrying it.
  if (webhook.event !== "charge.success" || !webhook.data?.reference) {
    return jsonResponse(200, { received: true });
  }

  const reference = webhook.data.reference;
  try {
    const transaction = await verifyTransaction(reference, secretKey);
    if (!transaction) return jsonResponse(200, { received: true });
    const store = openBookingStore(event);
    // Cargo payments are marked in their metadata; everything else is a courier booking.
    const result =
      transaction.metadata?.kind === "cargo"
        ? await fulfilPaidCargo(reference, transaction, store)
        : await fulfilPaidBooking(reference, transaction, store);
    console.log(`Webhook handled ${reference}: ${result.status}`);
    return jsonResponse(200, { received: true });
  } catch (err) {
    if (err instanceof PaymentRejected) {
      // Not one of our payments, or not valid for a booking. Nothing to retry.
      console.warn(`Webhook ignored payment ${reference}: ${err.message}`);
      return jsonResponse(200, { received: true });
    }
    // A real failure (for example Paystack unreachable): let Paystack retry.
    console.error(`Webhook failed for ${reference}:`, err);
    return jsonResponse(500, { error: "Try again" });
  }
};
