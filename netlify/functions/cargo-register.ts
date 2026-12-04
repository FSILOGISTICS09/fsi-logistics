// Starts a cargo payment. The customer's details are checked and the price is
// worked out again here on the server, a tracking code is made, and a Paystack
// payment is started for that exact amount. Nothing is told to Fsi yet: that
// happens once the payment is confirmed (cargo-confirm, or Paystack's webhook).
//
// Cargo is not booked through Terminal, so unlike courier bookings this does
// not care whether Terminal is on its sandbox or live.

import { randomBytes } from "node:crypto";
import type { Handler } from "@netlify/functions";
import { jsonResponse } from "../lib/terminal";
import { paystackFetch, paystackSecretKey } from "../lib/paystack";
import { generateTrackingCode, readCargoOrder } from "../lib/cargo";

function newCargoReference(): string {
  return `CGO-${Date.now().toString(36).toUpperCase()}-${randomBytes(5).toString("hex").toUpperCase()}`;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const secretKey = paystackSecretKey();
  if (!secretKey) {
    console.error("Cargo payment unavailable: PAYSTACK_SECRET_KEY is missing or invalid");
    return jsonResponse(503, {
      error: "Cargo payment is unavailable right now. Please contact FSI Logistics on WhatsApp.",
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const read = readCargoOrder(payload);
  if (!read.ok) return jsonResponse(400, { error: read.error });
  const { order, quote, service } = read;

  const reference = newCargoReference();
  const trackingCode = generateTrackingCode();

  try {
    const response = await paystackFetch("/transaction/initialize", secretKey, {
      method: "POST",
      body: JSON.stringify({
        // The sender's own email, so Paystack sends the receipt to the customer.
        email: order.sender.email,
        amount: quote.total * 100,
        currency: "NGN",
        reference,
        metadata: {
          kind: "cargo",
          tracking_code: trackingCode,
          quote_total: quote.total,
          weight_billed_kg: quote.billedWeightKg,
          order,
          custom_fields: [
            { display_name: "Cargo", variable_name: "cargo", value: `${trackingCode}, ${service.countryLabel}` },
            { display_name: "Sender", variable_name: "sender", value: `${order.sender.name}, ${order.sender.phone}` },
          ],
        },
      }),
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.data?.access_code) {
      console.error(`Paystack initialize failed for cargo (${response.status}):`, body?.message);
      return jsonResponse(502, { error: "We couldn't start the payment. Please try again shortly." });
    }

    return jsonResponse(200, {
      accessCode: body.data.access_code,
      reference,
      trackingCode,
      quote,
    });
  } catch (err) {
    console.error("Cargo payment start failed:", err);
    return jsonResponse(502, { error: "We couldn't start the payment. Please try again shortly." });
  }
};
