// Secure proxy for Terminal Africa's shipment tracking API.
//
// Terminal's API requires a SECRET_KEY (full account access — it can create
// shipments and spend the account wallet, not just read data), so it must
// never be sent to the browser. This function holds that key server-side,
// read from the TERMINAL_SECRET_KEY environment variable set in the Netlify
// dashboard — it should never be committed to the repo or pasted into chat.
//
// Customers can look a shipment up two ways:
//   - by Terminal's own reference (SH-...), which is used directly, or
//   - by the carrier's tracking number, which we search for first.
// Then two calls run in parallel:
//   1. Track a Shipment — status + real event history
//   2. Get Shipment — the fuller shipment document, the only place the
//      `extras` object (carrier tracking number/URL) reliably appears.
//
// The Get Shipment response contains sensitive data — full addresses for
// both parties, and Fsi's own account/wallet details — so this function only
// ever hand-picks the specific fields the tracking page needs, never the raw
// payload. The lookup value is also validated before it goes anywhere near a
// Terminal URL, so a visitor can't steer the secret key at other endpoints.
import type { Handler } from "@netlify/functions";
import {
  TERMINAL_V1_BASE,
  isTimeoutError,
  jsonResponse,
  terminalFetch,
} from "../lib/terminal";

// Defaults to the live API, but can be pointed at Terminal's sandbox
// (https://sandbox.terminal.africa/v1) by setting TERMINAL_API_BASE in
// Netlify's environment variables.
const TERMINAL_V2_BASE = TERMINAL_V1_BASE.replace("/v1", "/v2");

const TERMINAL_REFERENCE = /^SH-[A-Z0-9]{6,32}$/i;
const CARRIER_TRACKING_NUMBER = /^[A-Za-z0-9_-]{3,64}$/;

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const trackingNumber = event.queryStringParameters?.number?.trim();

  if (!trackingNumber) {
    return jsonResponse(400, { error: "Missing tracking number" });
  }

  const isTerminalReference = TERMINAL_REFERENCE.test(trackingNumber);
  if (!isTerminalReference && !CARRIER_TRACKING_NUMBER.test(trackingNumber)) {
    return jsonResponse(400, { error: "That tracking number doesn't look right" });
  }

  const secretKey = process.env.TERMINAL_SECRET_KEY;
  if (!secretKey) {
    return jsonResponse(500, {
      error: "Server is not configured with a Terminal API key yet",
    });
  }

  const authHeaders = { Authorization: `Bearer ${secretKey}` };

  try {
    let shipmentId: string | undefined;

    if (isTerminalReference) {
      shipmentId = trackingNumber.toUpperCase();
    } else {
      const searchRes = await terminalFetch(
        `${TERMINAL_V2_BASE}/shipments?search=${encodeURIComponent(
          trackingNumber
        )}`,
        { headers: authHeaders }
      );

      if (!searchRes.ok) {
        console.error("Terminal search failed:", searchRes.status);
        return jsonResponse(502, {
          error: "We couldn't look that up right now. Please try again shortly.",
        });
      }

      const searchData = await searchRes.json();
      shipmentId = searchData?.data?.[0]?.shipment_id;
    }

    if (!shipmentId) {
      return jsonResponse(404, {
        error: "No shipment found for that tracking number",
      });
    }

    const encodedId = encodeURIComponent(shipmentId);
    const [trackRes, shipmentRes] = await Promise.all([
      terminalFetch(`${TERMINAL_V1_BASE}/shipments/track/${encodedId}`, {
        headers: authHeaders,
      }),
      terminalFetch(`${TERMINAL_V1_BASE}/shipments/${encodedId}`, {
        headers: authHeaders,
      }),
    ]);

    if (!trackRes.ok) {
      const isNotFound = trackRes.status === 404 || trackRes.status === 400;
      if (!isNotFound) console.error("Terminal tracking failed:", trackRes.status);
      return jsonResponse(isNotFound ? 404 : 502, {
        error: isNotFound
          ? "No shipment found for that tracking number"
          : "We couldn't look that up right now. Please try again shortly.",
      });
    }

    const trackData = await trackRes.json();
    const d = trackData?.data ?? {};

    // The Get Shipment call is a bonus, not essential — if it fails for any
    // reason, degrade gracefully and just omit the carrier link.
    let extras: Record<string, unknown> = {};
    if (shipmentRes.ok) {
      const shipmentData = await shipmentRes.json();
      extras = shipmentData?.data?.extras ?? {};
    }

    // Only ever hand the browser a real web link, never something like a
    // javascript: URL.
    const rawTrackingUrl =
      (extras.carrier_tracking_url as string) ||
      (extras.tracking_url as string) ||
      "";
    const carrierTrackingUrl = /^https:\/\//i.test(rawTrackingUrl)
      ? rawTrackingUrl
      : null;

    // Only return what the public tracking page actually needs (see the note
    // at the top about personal data in the full payload).
    return jsonResponse(200, {
      status: d.status ?? null, // draft | pending | confirmed | in-transit | delivered | cancelled
      carrierName: d.carrier?.name ?? null,
      pickupDate: d.pickup_date || null,
      deliveryDate: d.delivery_date || null,
      carrierTrackingNumber: (extras.tracking_number as string) || null,
      carrierTrackingUrl,
      // Each event has description, location and created_at. The carrier's own
      // status code varies by carrier, so it's not used here.
      events: Array.isArray(d.events)
        ? d.events.map((e: Record<string, unknown>) => ({
            description: e.description ?? null,
            location: e.location ?? null,
            createdAt: e.created_at ?? null,
          }))
        : [],
    });
  } catch (err) {
    console.error("Terminal tracking proxy error:", err);
    return jsonResponse(isTimeoutError(err) ? 504 : 500, {
      error: isTimeoutError(err)
        ? "The tracking service is taking too long. Please try again."
        : "Something went wrong looking up that shipment",
    });
  }
};
