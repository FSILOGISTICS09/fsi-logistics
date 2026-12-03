// Fsi's page for finishing a booking that was paid for but held, usually
// because the Terminal wallet was empty. Fsi tops up the wallet, opens the link
// from the alert email, types the admin key and presses the button.
//
// Opening the page only SHOWS things. Nothing is booked until the button
// (a POST) is pressed, so an email scanner that pre-opens links can't book
// anything. The admin key (ADMIN_KEY in Netlify) is typed in, never put in a
// link.

import { timingSafeEqual } from "node:crypto";
import type { Handler } from "@netlify/functions";
import { paystackSecretKey, verifyTransaction } from "../lib/paystack";
import { PaymentRejected, listHeldBookings, retryHeldBooking } from "../lib/booking";
import { openBookingStore } from "../lib/booking-store";

const REFERENCE = /^FSI-[A-Z0-9]{6,14}-[A-Z0-9]{6,14}$/;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function page(title: string, body: string, statusCode = 200) {
  return {
    statusCode,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
    body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1a1a1a;line-height:1.5}h1{font-size:22px}input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #ccc;width:100%;box-sizing:border-box;margin-top:6px}button{background:#d12c6c;color:#fff;border:0;font-weight:600;cursor:pointer;margin-top:16px}.box{background:#f6f6f6;border-radius:10px;padding:12px 14px;margin:14px 0;word-break:break-word}.ok{color:#127a3a}.bad{color:#b3261e}small{color:#666}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`,
  };
}

function keyIsValid(given: string): boolean {
  const expected = process.env.ADMIN_KEY ?? "";
  if (expected.length < 20) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function form(reference: string, action: string, buttonLabel: string, note = "") {
  return `<form method="POST">
<input type="hidden" name="reference" value="${escapeHtml(reference)}">
<input type="hidden" name="action" value="${escapeHtml(action)}">
${note}
<label>Admin key<input type="password" name="key" autocomplete="off" required></label>
<button type="submit">${escapeHtml(buttonLabel)}</button></form>`;
}

export const handler: Handler = async (event) => {
  if (!process.env.ADMIN_KEY || process.env.ADMIN_KEY.length < 20) {
    return page("Not set up", "<p class=\"bad\">ADMIN_KEY is not set (it needs at least 20 characters) in the site's environment variables.</p>", 500);
  }

  if (event.httpMethod === "GET") {
    const reference = (event.queryStringParameters?.reference ?? "").trim().toUpperCase();
    if (REFERENCE.test(reference)) {
      return page(
        "Complete booking",
        `<p>Payment reference</p><div class="box">${escapeHtml(reference)}</div>
<p>Only press the button <b>after</b> topping up the Terminal wallet. The booking will be made and the wallet charged.</p>
${form(reference, "retry", "Complete this booking")}`
      );
    }
    return page(
      "Held bookings",
      `<p>Payments received that are not booked yet.</p>${form("", "list", "Show held bookings")}`
    );
  }

  if (event.httpMethod !== "POST") return page("Not allowed", "<p>Method not allowed.</p>", 405);

  const fields = new URLSearchParams(event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "");
  if (!keyIsValid(fields.get("key") ?? "")) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    console.error("retry-booking: wrong admin key");
    return page("Wrong key", "<p class=\"bad\">That key is not right.</p>", 401);
  }

  const secretKey = paystackSecretKey();
  if (!secretKey) return page("Not set up", "<p class=\"bad\">Paystack is not configured.</p>", 500);
  const store = openBookingStore(event);

  try {
    if (fields.get("action") === "list") {
      const held = await listHeldBookings(store);
      if (held.length === 0) return page("Held bookings", "<p class=\"ok\">Nothing is held. Every payment is booked.</p>");
      const rows = held
        .map((item) => {
          const when = item.since ? new Date(item.since).toLocaleString("en-NG", { timeZone: "Africa/Lagos" }) : "unknown time";
          return `<div class="box"><b>${escapeHtml(item.reference)}</b><br><small>${escapeHtml(when)}</small><br>${escapeHtml(item.reason)}<br><a href="?reference=${encodeURIComponent(item.reference)}">Open this booking</a></div>`;
        })
        .join("");
      return page("Held bookings", rows);
    }

    const reference = (fields.get("reference") ?? "").trim().toUpperCase();
    if (!REFERENCE.test(reference)) return page("Invalid", "<p class=\"bad\">That payment reference is not valid.</p>", 400);

    const transaction = await verifyTransaction(reference, secretKey);
    if (!transaction) return page("Not found", "<p class=\"bad\">Paystack has no such payment.</p>", 404);

    const result = await retryHeldBooking(reference, transaction, store);
    const retry = form(reference, "retry", "Try again");

    switch (result.status) {
      case "booked":
        return page(
          "Booked",
          `<p class="ok">${result.alreadyBooked ? "This shipment was already booked, so nothing was charged again." : "Booked and the wallet was charged."}</p>
<div class="box">Courier: ${escapeHtml(result.carrierName ?? "unknown")}<br>Tracking number: ${escapeHtml(result.trackingNumber ?? "not available yet")}</div>
<p>Send the customer their tracking number on WhatsApp.</p>`
        );
      case "busy":
        return page("In progress", `<p>Another attempt is running for this payment. Wait a minute, then try again.</p>${retry}`);
      case "not-held":
        return page("Nothing to do", `<p>${escapeHtml(result.detail)}</p>`, 404);
      case "failed":
        return page(
          "Could not book",
          `<p class="bad">Terminal still refused it:</p><div class="box">${escapeHtml(result.reason)}</div>
<p>If the wallet needs more money, top it up and try again. If the shipment has expired or the reason is something else, contact the customer and refund the payment in Paystack.</p>${retry}`
        );
    }
  } catch (err) {
    if (err instanceof PaymentRejected) {
      return page("Rejected", `<p class="bad">That payment can't be used: ${escapeHtml(err.message)}</p>`, 400);
    }
    console.error("retry-booking error:", err);
    return page("Error", "<p class=\"bad\">Something went wrong. Try again in a minute.</p>", 500);
  }
  return page("Error", "<p class=\"bad\">Unexpected state.</p>", 500);
};
