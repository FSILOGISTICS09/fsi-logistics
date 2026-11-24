// Step 2 of the booking flow: arrange the shipment for real, using the
// shipment_id and rate_id from book-quote.ts. Fully automatic per Fsi's
// decision — no manual review step, this goes straight through.
//
// Handles the drop-off requirement automatically if the chosen rate needs
// one (some international rates do, e.g. DHL) — the customer never sees or
// picks a drop-off location; it's resolved server-side against Fsi's own
// Lagos side, since that's where drop-off happens, not the destination.
//
// duty_payer is "sender": the carrier texts a payment link to the phone number
// on the shipment once it clears customs abroad. The pickup contact's phone is
// the customer's (see buildPickupContact), so that routes correctly. Terminal's
// booking EMAIL goes to Fsi's own address, who forward it to the customer.
//
// NOTE: until payment is added, this endpoint books on Fsi's wallet for anyone
// who can reach it. Keep live keys off any public deployment until the payment
// step gates it.

import type { Handler } from "@netlify/functions";
import {
  EMAIL_PATTERN,
  TERMINAL_V1_BASE,
  cleanText,
  isTimeoutError,
  jsonResponse,
  publicTerminalError,
  terminalFetch,
} from "../lib/terminal";

// TODO: create a dedicated Formspree form for booking notifications and
// replace this. Until it's replaced, notifications are skipped with a warning
// in the function logs rather than failing silently.
const BOOKING_NOTIFICATION_ENDPOINT =
  "https://formspree.io/f/REPLACE_WITH_BOOKING_FORM_ID";

const SHIPMENT_ID = /^SH-[A-Z0-9]{6,32}$/i;
const RATE_ID = /^[A-Za-z0-9_-]{6,64}$/;
const CARRIER_SLUG = /^[a-z0-9_-]{1,40}$/i;

async function notifyFsi(data: {
  shipmentId: string;
  trackingNumber: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  recipientName: string;
  recipientLocation: string;
  carrierName: string | null;
  totalCharged: number | undefined;
}) {
  if (BOOKING_NOTIFICATION_ENDPOINT.includes("REPLACE_WITH")) {
    console.warn(
      `Booking ${data.shipmentId} made but no notification sent: Formspree booking form not configured yet.`
    );
    return;
  }

  try {
    const res = await fetch(BOOKING_NOTIFICATION_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        _subject: `New shipment booked — ${data.shipmentId}`,
        shipment_id: data.shipmentId,
        tracking_number: data.trackingNumber || "Not yet available",
        customer_name: data.customerName,
        customer_phone: data.customerPhone,
        customer_email: data.customerEmail,
        recipient: data.recipientName,
        destination: data.recipientLocation,
        carrier: data.carrierName || "Unknown",
        total_charged: data.totalCharged
          ? `₦${data.totalCharged}`
          : "Not provided",
      }),
    });
    if (!res.ok) {
      console.error(`Booking notification rejected (${res.status}) for ${data.shipmentId}`);
    }
  } catch (err) {
    // A failed notification must never block the booking itself — log it and
    // carry on.
    console.error("Fsi booking notification failed:", err);
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const secretKey = process.env.TERMINAL_SECRET_KEY;
  if (!secretKey) {
    return jsonResponse(500, {
      error: "Server is not configured with a Terminal API key yet",
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const customer = payload.customer as Record<string, unknown> | undefined;
  const recipient = payload.recipient as Record<string, unknown> | undefined;

  const shipmentId = cleanText(payload.shipmentId, 40);
  const rateId = cleanText(payload.rateId, 64);
  const carrierSlug = cleanText(payload.carrierSlug, 40);
  const dropoffRequired = payload.dropoffRequired === true;
  const customerName = cleanText(customer?.name);
  const customerPhone = cleanText(customer?.phone, 30);
  const customerEmail = cleanText(customer?.email);
  const totalCharged =
    typeof payload.totalCharged === "number" && Number.isFinite(payload.totalCharged)
      ? payload.totalCharged
      : undefined;

  if (!shipmentId || !rateId || !customerName || !customerPhone || !customerEmail) {
    return jsonResponse(400, { error: "Missing required confirmation details" });
  }

  if (
    !SHIPMENT_ID.test(shipmentId) ||
    !RATE_ID.test(rateId) ||
    (carrierSlug && !CARRIER_SLUG.test(carrierSlug)) ||
    !EMAIL_PATTERN.test(customerEmail)
  ) {
    return jsonResponse(400, { error: "Invalid confirmation details" });
  }

  const authHeaders = {
    Authorization: `Bearer ${secretKey}`,
    "Content-Type": "application/json",
  };

  try {
    let dropoffId: string | undefined;

    // If this rate requires a drop-off, resolve one automatically against
    // Fsi's own Lagos side — the customer never has to think about this.
    if (dropoffRequired && carrierSlug) {
      const dropoffRes = await terminalFetch(
        `${TERMINAL_V1_BASE}/carriers/locations/drop-off?country=NG&state=Lagos&carrier=${encodeURIComponent(
          carrierSlug
        )}`,
        { headers: authHeaders }
      );
      if (dropoffRes.ok) {
        const dropoffData = await dropoffRes.json();
        dropoffId = dropoffData?.data?.[0]?.dropoff_id;
      }
      // If no drop-off location comes back, proceed without one — Terminal
      // rejects the arrange-pickup call with a clear error if it's genuinely
      // required, which is safer than guessing an ID.
    }

    const arrangeRes = await terminalFetch(`${TERMINAL_V1_BASE}/shipments/pickup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        shipment_id: shipmentId,
        rate_id: rateId,
        duty_payer: "sender",
        ...(dropoffId ? { dropoff_id: dropoffId } : {}),
      }),
    });

    if (!arrangeRes.ok) {
      const body = await arrangeRes.json().catch(() => ({}));
      // Logged in full (this is where an empty wallet shows up) but never
      // passed to the customer unfiltered.
      console.error(
        `Terminal booking failed for ${shipmentId}:`,
        arrangeRes.status,
        body?.message
      );
      return jsonResponse(502, {
        error: publicTerminalError(
          arrangeRes.status,
          body?.message,
          "We couldn't complete that booking right now. Please contact FSI Logistics so we can help."
        ),
      });
    }

    const arrangeData = await arrangeRes.json();
    const shipment = arrangeData?.data ?? {};
    const extras = shipment?.extras ?? {};
    const trackingNumber = extras.tracking_number || null;
    const carrierName = shipment?.metadata?.selected_rate?.carrier_name || null;

    // Waits for the notification (short timeout) so it isn't cut off when the
    // function returns; a failure here is logged but never blocks the booking.
    await notifyFsi({
      shipmentId,
      trackingNumber,
      customerName,
      customerPhone,
      customerEmail,
      recipientName:
        `${cleanText(recipient?.firstName) || ""} ${
          cleanText(recipient?.lastName) || ""
        }`.trim() || "Not provided",
      recipientLocation: `${cleanText(recipient?.city) || ""}, ${
        cleanText(recipient?.country, 60) || ""
      }`.trim(),
      carrierName,
      totalCharged,
    });

    return jsonResponse(200, {
      shipmentId,
      trackingNumber,
      carrierName,
      status: shipment?.status ?? null,
    });
  } catch (err) {
    console.error("Book confirm proxy error:", err);
    return jsonResponse(isTimeoutError(err) ? 504 : 500, {
      error: isTimeoutError(err)
        ? "The courier service is taking too long. Please check with FSI Logistics before trying again."
        : "Something went wrong booking that shipment",
    });
  }
};
