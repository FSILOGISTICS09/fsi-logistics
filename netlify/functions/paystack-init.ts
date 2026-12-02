// Starts a Paystack payment for a courier the customer has chosen.
//
// The price comes from the signed quote made by book-quote, never from the
// browser, and goes to Paystack in kobo. Everything needed to book the shipment
// after payment rides along in the payment's metadata, so the webhook can finish
// the job even if the customer closes the page.
//
// Paystack needs an email on every payment. Customers no longer enter one, so
// all payments use Fsi's address (receipts go to Fsi, as with Terminal's
// booking email) and the customer's name and phone are in the metadata.

import { randomBytes } from "node:crypto";
import type { Handler } from "@netlify/functions";
import { cleanText, jsonResponse } from "../lib/terminal";
import { quoteSigningSecret, verifyQuote } from "../lib/quote-token";
import { paystackFetch, paystackSecretKey } from "../lib/paystack";
import { modeMismatch } from "../lib/modes";
import { sendAlert } from "../lib/alerts";
import { ensureVerifiedSender } from "../lib/sender-verification";
import { HUB_ADDRESS } from "../../src/data/brand";

function newReference(): string {
  const time = Date.now().toString(36).toUpperCase();
  const random = randomBytes(5).toString("hex").toUpperCase();
  return `FSI-${time}-${random}`;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const secretKey = paystackSecretKey();
  const signingSecret = quoteSigningSecret();
  if (!secretKey || !signingSecret) {
    console.error(
      "Payments are not configured: check PAYSTACK_SECRET_KEY and QUOTE_SIGNING_SECRET"
    );
    return jsonResponse(500, {
      error: "Payments are not set up yet. Please contact FSI Logistics.",
    });
  }

  const mismatch = modeMismatch(secretKey);
  if (mismatch) {
    console.error(`Refusing to start a payment: ${mismatch}`);
    return jsonResponse(503, {
      error:
        "Payments are temporarily unavailable. Please contact FSI Logistics.",
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const quote = verifyQuote(payload.quoteToken, signingSecret);
  if (!quote) {
    return jsonResponse(400, {
      error:
        "Your price has expired. Please go back and choose your courier again.",
    });
  }

  const customer = (payload.customer ?? {}) as Record<string, unknown>;
  const recipient = (payload.recipient ?? {}) as Record<string, unknown>;
  const customerName = cleanText(customer.name);
  const customerPhone = cleanText(customer.phone, 30);
  const recipientName = `${cleanText(recipient.firstName) ?? ""} ${
    cleanText(recipient.lastName) ?? ""
  }`.trim();
  const recipientLocation = `${cleanText(recipient.city) ?? ""}, ${
    cleanText(recipient.country, 60) ?? ""
  }`;

  if (!customerName || !customerPhone || !recipientName) {
    return jsonResponse(400, { error: "Missing booking details" });
  }

  // Couriers like DHL only book a shipment whose sender is NIN-verified. Fsi is
  // the sender for those, so do the verification now, before any money is taken.
  if (quote.requiresSenderVerification) {
    const sender = await ensureVerifiedSender({
      event,
      shipmentId: quote.shipmentId,
      senderAddressId: quote.senderAddressId,
      customerPhone,
    });
    if (!sender.ok) {
      console.error(
        `Sender verification failed for ${quote.shipmentId}: ${sender.reason}`
      );
      await sendAlert(
        "sender-verification",
        "a courier can't be booked: sender verification failed",
        `${sender.reason}\n\nCustomers who choose this courier are being told it is unavailable until this is fixed.`
      );
      return jsonResponse(503, {
        error:
          "This courier can't be booked right now. Please choose another courier or contact FSI Logistics on WhatsApp.",
      });
    }
  }

  const reference = newReference();

  try {
    const response = await paystackFetch("/transaction/initialize", secretKey, {
      method: "POST",
      body: JSON.stringify({
        email: HUB_ADDRESS.email,
        amount: quote.amount * 100,
        currency: "NGN",
        reference,
        metadata: {
          shipment_id: quote.shipmentId,
          rate_id: quote.rateId,
          carrier_slug: quote.carrierSlug,
          dropoff_required: quote.dropoffRequired,
          quote_amount: quote.amount,
          card_id: quote.cardId,
          customer_name: customerName,
          customer_phone: customerPhone,
          recipient_name: recipientName,
          recipient_location: recipientLocation,
          // Shown on the transaction in the Paystack dashboard.
          custom_fields: [
            {
              display_name: "Customer",
              variable_name: "customer",
              value: `${customerName}, ${customerPhone}`,
            },
            {
              display_name: "Recipient",
              variable_name: "recipient",
              value: `${recipientName}, ${recipientLocation}`,
            },
            {
              display_name: "Shipment",
              variable_name: "shipment",
              value: quote.shipmentId,
            },
          ],
        },
      }),
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.data?.access_code) {
      console.error(
        `Paystack initialize failed (${response.status}):`,
        body?.message
      );
      return jsonResponse(502, {
        error: "We couldn't start the payment. Please try again shortly.",
      });
    }

    return jsonResponse(200, { accessCode: body.data.access_code, reference });
  } catch (err) {
    console.error("Paystack initialize error:", err);
    return jsonResponse(502, {
      error: "We couldn't reach the payment service. Please try again shortly.",
    });
  }
};
