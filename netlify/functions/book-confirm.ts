// Called by the browser after the Paystack popup reports success. It does not
// take the browser's word for it: it asks Paystack what happened to the payment,
// and only then books the shipment (see lib/booking.ts, which also guards
// against the same payment being booked twice).

import { connectLambda, getStore } from "@netlify/blobs";
import type { Handler } from "@netlify/functions";
import { isTimeoutError, jsonResponse } from "../lib/terminal";
import { paystackSecretKey, verifyTransaction } from "../lib/paystack";
import { PaymentRejected, fulfilPaidBooking } from "../lib/booking";

const REFERENCE = /^FSI-[A-Z0-9]{6,14}-[A-Z0-9]{6,14}$/;

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const secretKey = paystackSecretKey();
  if (!secretKey) {
    return jsonResponse(500, { error: "Payments are not set up yet. Please contact FSI Logistics." });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const reference = typeof payload.reference === "string" ? payload.reference.trim().toUpperCase() : "";
  if (!REFERENCE.test(reference)) {
    return jsonResponse(400, { error: "Invalid payment reference" });
  }

  try {
    const transaction = await verifyTransaction(reference, secretKey);
    if (!transaction) {
      return jsonResponse(404, { error: "We couldn't find that payment." });
    }
    if (transaction.status !== "success") {
      return jsonResponse(402, {
        error: "We haven't received that payment yet. If you were charged, contact FSI Logistics with your reference.",
        status: transaction.status,
      });
    }

    connectLambda(event as unknown as Parameters<typeof connectLambda>[0]);
    const store = getStore({ name: "bookings", consistency: "strong" });
    const result = await fulfilPaidBooking(reference, transaction, store);

    return jsonResponse(200, { ...result, reference });
  } catch (err) {
    if (err instanceof PaymentRejected) {
      console.error(`Payment ${reference} rejected: ${err.message}`);
      return jsonResponse(400, { error: "That payment can't be used for a booking. Please contact FSI Logistics." });
    }
    console.error("Book confirm error:", err);
    return jsonResponse(isTimeoutError(err) ? 504 : 500, {
      error: "Something went wrong finishing your booking. If you were charged, contact FSI Logistics with your reference.",
    });
  }
};
