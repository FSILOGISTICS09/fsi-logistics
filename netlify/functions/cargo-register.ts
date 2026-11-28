// Registers a cargo shipment. Cargo is not booked through Terminal: this
// validates the details, recomputes the estimate on the server, creates a
// tracking code and emails everything to Fsi (through a Formspree form), who
// confirm the weight, take payment, and add the code to the tracking Sheet.
//
// Needs CARGO_NOTIFICATION_URL (a Formspree form that emails Fsi). Without it
// no code is issued, because a code Fsi never heard about would be useless.

import { randomInt } from "node:crypto";
import type { Handler } from "@netlify/functions";
import { cleanText, EMAIL_PATTERN, jsonResponse } from "../lib/terminal";
import { findCargoService, quoteCargo } from "../../src/data/cargo";

const MAX_WEIGHT_KG = 2000;
// No 0, 1, I or O: they look alike when a code is read out or typed.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateTrackingCode(): string {
  let suffix = "";
  for (let index = 0; index < 6; index += 1) {
    suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return `FSI-CG-${suffix}`;
}

interface Person {
  name: string;
  address: string;
  phone: string;
  email: string;
}

function readPerson(raw: unknown): Person | null {
  const source = (raw ?? {}) as Record<string, unknown>;
  const name = cleanText(source.name, 100);
  const address = cleanText(source.address, 300);
  const phone = cleanText(source.phone, 30);
  const email = cleanText(source.email, 120);
  if (!name || !address || !phone || !email || !EMAIL_PATTERN.test(email)) {
    return null;
  }
  return { name, address, phone, email };
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const service = findCargoService(String(payload.serviceId ?? ""));
  const weightKg = Number(payload.weightKg);
  const exclusive = payload.exclusive === true;
  const sender = readPerson(payload.sender);
  const receiver = readPerson(payload.receiver);
  const cargo = (payload.cargo ?? {}) as Record<string, unknown>;
  const description = cleanText(cargo.description, 300);
  const packages = Number(cargo.packages);

  if (!service || !Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
    return jsonResponse(400, { error: "Please choose a service and enter a valid weight" });
  }
  if (!sender || !receiver) {
    return jsonResponse(400, {
      error: "Please fill in every sender and receiver detail, with valid emails",
    });
  }
  if (!description || !Number.isInteger(packages) || packages < 1 || packages > 500) {
    return jsonResponse(400, { error: "Please describe the cargo and enter the number of packages" });
  }
  if (exclusive && service.exclusiveRatePerKg === null) {
    return jsonResponse(400, { error: "Exclusive items are only accepted on the UK service" });
  }

  if (service.fishBookedSeparately) {
    if (payload.confirmsNoFish !== true) {
      return jsonResponse(400, {
        error: "Fish and fish products can't travel with other items on this service. Please message us on WhatsApp to book them separately.",
      });
    }
  }

  const quote = quoteCargo(service, weightKg, exclusive);
  if (!quote) {
    return jsonResponse(400, { error: "Please enter a valid weight" });
  }

  const endpoint = process.env.CARGO_NOTIFICATION_URL;
  if (!endpoint) {
    console.error("CARGO_NOTIFICATION_URL is not set: cargo registration is unavailable");
    return jsonResponse(503, {
      error: "Cargo registration is unavailable right now. Please contact FSI Logistics on WhatsApp.",
    });
  }

  const trackingCode = generateTrackingCode();
  const destination = `${service.countryLabel} (${
    service.mode === "doorstep"
      ? "doorstep"
      : `pickup from ${service.pickupPoint}`
  })`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        _subject: `New cargo registration ${trackingCode}`,
        tracking_code: trackingCode,
        service: destination,
        exclusive_items: exclusive ? "Yes" : "No",
        weight_declared_kg: weightKg,
        weight_billed_kg: quote.billedWeightKg,
        rate_per_kg: quote.ratePerKg,
        promo_applied: quote.promoApplied ? "Yes" : "No",
        handling_fee: quote.handlingFee,
        estimated_total: `₦${quote.total.toLocaleString("en-NG")}`,
        cargo_description: description,
        packages,
        sender_name: sender.name,
        sender_address: sender.address,
        sender_phone: sender.phone,
        sender_email: sender.email,
        receiver_name: receiver.name,
        receiver_address: receiver.address,
        receiver_phone: receiver.phone,
        receiver_email: receiver.email,
        next_step: `Add ${trackingCode} to the tracking Sheet with status "Registered", confirm the weight with the customer and send payment details.`,
      }),
    });

    if (!response.ok) {
      console.error(`Cargo notification rejected (${response.status}) for ${trackingCode}`);
      return jsonResponse(502, {
        error: "We couldn't record your cargo just now. Please try again, or contact FSI Logistics on WhatsApp.",
      });
    }
  } catch (err) {
    console.error("Cargo notification failed:", err);
    return jsonResponse(502, {
      error: "We couldn't record your cargo just now. Please try again, or contact FSI Logistics on WhatsApp.",
    });
  }

  return jsonResponse(200, { trackingCode, quote });
};
