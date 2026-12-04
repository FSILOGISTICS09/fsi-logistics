// Called by the browser after the Paystack popup reports success for a cargo
// payment. It asks Paystack what happened to the payment rather than taking the
// browser's word for it. (lib/cargo.ts makes sure Fsi is only told once.)

import type { Handler } from "@netlify/functions";
import { isTimeoutError, jsonResponse } from "../lib/terminal";
import { paystackSecretKey, verifyTransaction } from "../lib/paystack";
import { PaymentRejected } from "../lib/booking";
import { CARGO_REFERENCE, fulfilPaidCargo } from "../lib/cargo";
import { openBookingStore } from "../lib/booking-store";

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
  if (!CARGO_REFERENCE.test(reference)) {
    return jsonResponse(400, { error: "Invalid payment reference" });
  }

  try {
    const transaction = await verifyTransaction(reference, secretKey);
    if (!transaction) return jsonResponse(404, { error: "We couldn't find that payment." });
    if (transaction.status !== "success") {
      return jsonResponse(402, {
        error: "We haven't received that payment yet. If you were charged, contact FSI Logistics with your reference.",
        status: transaction.status,
      });
    }
    const result = await fulfilPaidCargo(reference, transaction, openBookingStore(event));
    return jsonResponse(200, { ...result, reference });
  } catch (err) {
    if (err instanceof PaymentRejected) {
      console.error(`Cargo payment ${reference} rejected: ${err.message}`);
      return jsonResponse(400, { error: "That payment can't be used for cargo. Please contact FSI Logistics." });
    }
    console.error("Cargo confirm error:", err);
    return jsonResponse(isTimeoutError(err) ? 504 : 500, {
      error: "Something went wrong finishing your cargo order. If you were charged, contact FSI Logistics with your reference.",
    });
  }
};
