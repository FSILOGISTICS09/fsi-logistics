// Step 1 of the booking flow: create a real draft shipment using the
// customer's actual recipient details, then fetch real rates for it. The same
// shipment_id carries through to Arrange Pickup in book-confirm.ts.
//
// Pickup contact is the hybrid Fsi confirmed: Fsi's own address and email
// (packages are dropped off at Fsi's hub, and Terminal's booking email goes to
// Fsi, who forward it to the customer), but the customer's name and phone
// number (so carriers and duty-payment SMS links reach the right person).
// See buildPickupContact in src/data/brand.ts.

import type { Handler } from "@netlify/functions";
import { buildPickupContact } from "../../src/data/brand";
import { hubEmail } from "../lib/hub";
import { phoneProblem, toInternationalPhone } from "../../src/utils/phone";
import { quotesFor, regionForCountry } from "../../src/data/rates";
import { sendAlert } from "../lib/alerts";
import { testFlatPrice } from "../lib/modes";
import { quoteSigningSecret, signQuote } from "../lib/quote-token";
import {
  EMAIL_PATTERN,
  TERMINAL_V1_BASE,
  cleanText,
  isTimeoutError,
  jsonResponse,
  publicTerminalError,
  terminalFetch,
} from "../lib/terminal";

// Sanity limits so a bad or hostile request can't create nonsense shipments.
const MAX_WEIGHT_KG = 100;
const MAX_DECLARED_VALUE = 100_000_000;

// Picks which of Terminal's rates books a card. Terminal can return several
// rates for one carrier (for example FedEx at two speeds). "cheapest" takes the
// lowest price; "fastest" takes the quickest and must be strictly faster than
// the cheapest, otherwise there is no priority service to book.
function businessDays(deliveryTime: unknown): number {
  const match = /(\d+)/.exec(String(deliveryTime ?? ""));
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function pickTerminalRate(
  rates: Array<Record<string, unknown>>,
  slug: string,
  tier: "cheapest" | "fastest"
): Record<string, unknown> | null {
  const candidates = rates
    .filter((rate) => rate.carrier_slug === slug)
    .sort((a, b) => Number(a.amount) - Number(b.amount));
  if (candidates.length === 0) return null;

  const cheapest = candidates[0];
  if (tier === "cheapest") return cheapest;

  const fastest = [...candidates].sort(
    (a, b) =>
      businessDays(a.delivery_time) - businessDays(b.delivery_time) ||
      Number(b.amount) - Number(a.amount)
  )[0];
  return businessDays(fastest.delivery_time) < businessDays(cheapest.delivery_time)
    ? fastest
    : null;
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

  let payload: Record<string, Record<string, unknown> | undefined>;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid request body" });
  }

  const { customer, recipient, parcel } = payload;

  const customerName = cleanText(customer?.name);
  const customerPhone = cleanText(customer?.phone, 30);
  const firstName = cleanText(recipient?.firstName);
  const lastName = cleanText(recipient?.lastName);
  const recipientEmail = cleanText(recipient?.email);
  const recipientPhone = cleanText(recipient?.phone, 30);
  const line1 = cleanText(recipient?.line1, 200);
  const line2 = cleanText(recipient?.line2, 200) ?? "";
  const city = cleanText(recipient?.city);
  const state = cleanText(recipient?.state);
  const country = cleanText(recipient?.country, 60)?.toUpperCase();
  const zip = cleanText(recipient?.zip, 20) ?? "";
  const description = cleanText(parcel?.description, 200) ?? "Personal shipment";
  const weight = Number(parcel?.weight);
  const value = parcel?.value === undefined ? 1 : Number(parcel.value);

  if (
    !customerName ||
    !customerPhone ||
    !firstName ||
    !lastName ||
    !recipientEmail ||
    !recipientPhone ||
    !line1 ||
    !city ||
    !state ||
    !country
  ) {
    return jsonResponse(400, { error: "Missing required booking details" });
  }

  const phoneIssue =
    phoneProblem(customerPhone, "NG")?.replace("That", "Your") ??
    phoneProblem(recipientPhone, country);
  if (phoneIssue) {
    return jsonResponse(400, { error: phoneIssue });
  }

  if (!EMAIL_PATTERN.test(recipientEmail)) {
    return jsonResponse(400, { error: "Please enter a valid recipient email" });
  }

  if (!/^[A-Z]{2}$/.test(country)) {
    return jsonResponse(400, {
      error: "Please enter the destination country as a 2-letter code, for example DE",
    });
  }

  if (!Number.isFinite(weight) || weight <= 0 || weight > MAX_WEIGHT_KG) {
    return jsonResponse(400, {
      error: `Weight must be between 0 and ${MAX_WEIGHT_KG}kg`,
    });
  }

  if (!Number.isFinite(value) || value < 0 || value > MAX_DECLARED_VALUE) {
    return jsonResponse(400, { error: "Please check the declared value" });
  }

  // Countries without a rate card are quoted by Fsi on WhatsApp, so no Terminal
  // shipment is created for them.
  if (!regionForCountry(country)) {
    return jsonResponse(200, { manualQuote: true });
  }

  const signingSecret = quoteSigningSecret();
  if (!signingSecret) {
    console.error("QUOTE_SIGNING_SECRET is missing or shorter than 32 characters");
    return jsonResponse(500, { error: "Bookings are not set up yet. Please contact FSI Logistics." });
  }

  const cardQuotes = quotesFor(country, weight);
  if (cardQuotes.length === 0) {
    return jsonResponse(200, { manualQuote: true });
  }

  const authHeaders = {
    Authorization: `Bearer ${secretKey}`,
    "Content-Type": "application/json",
  };

  try {
    const quickRes = await terminalFetch(`${TERMINAL_V1_BASE}/shipments/quick`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        pickup_address: { ...buildPickupContact(customerName, customerPhone), email: hubEmail() },
        delivery_address: {
          first_name: firstName,
          last_name: lastName,
          email: recipientEmail,
          phone: toInternationalPhone(recipientPhone, country),
          line1,
          line2,
          city,
          state,
          country,
          zip,
        },
        parcel: {
          description,
          weight_unit: "kg",
          items: [
            {
              description,
              name: description,
              currency: "NGN",
              value: value || 1,
              quantity: 1,
              weight,
              weight_unit: "kg",
            },
          ],
        },
      }),
    });

    if (!quickRes.ok) {
      const body = await quickRes.json().catch(() => ({}));
      console.error("Terminal shipment creation failed:", quickRes.status, body?.message);
      return jsonResponse(502, {
        error: publicTerminalError(
          quickRes.status,
          body?.message,
          "We couldn't set up that shipment right now. Please try again shortly."
        ),
      });
    }

    const quickData = await quickRes.json();
    const shipmentId = quickData?.data?.shipment_id;
    // The sender address Terminal made for this shipment: what a NIN is verified
    // against for couriers that require it.
    const rawSenderAddressId = quickData?.data?.address_from?.address_id;
    const senderAddressId =
      typeof rawSenderAddressId === "string" && /^AD-[A-Za-z0-9]{4,40}$/.test(rawSenderAddressId)
        ? rawSenderAddressId
        : undefined;

    if (!shipmentId) {
      console.error("Terminal returned no shipment_id");
      return jsonResponse(502, {
        error: "We couldn't set up that shipment right now. Please try again shortly.",
      });
    }

    const ratesRes = await terminalFetch(
      `${TERMINAL_V1_BASE}/rates/shipment?shipment_id=${encodeURIComponent(shipmentId)}`,
      { headers: authHeaders }
    );

    if (!ratesRes.ok) {
      const body = await ratesRes.json().catch(() => ({}));
      console.error("Terminal rates lookup failed:", ratesRes.status, body?.message);
      return jsonResponse(502, {
        error: publicTerminalError(
          ratesRes.status,
          body?.message,
          "We couldn't get shipping options right now. Please try again shortly."
        ),
      });
    }

    const ratesData = await ratesRes.json();
    const rates = Array.isArray(ratesData?.data) ? ratesData.data : [];

    // TEMPORARY: set DEBUG_TERMINAL_RATES=true in Netlify to see, in the function
    // logs only, what Terminal returns for each route. Used to build the card to
    // Terminal mapping. Remove once the mapping is done.
    if (process.env.DEBUG_TERMINAL_RATES === "true") {
      console.log(
        "TERMINAL_RATES_DEBUG",
        JSON.stringify({
          route: `NG->${country}`,
          weightKg: weight,
          rates: rates.map((r: Record<string, unknown>) => ({
            carrier_slug: r.carrier_slug,
            carrier_name: r.carrier_name,
            service_code: r.service_code ?? r.service ?? null,
            amount: r.amount,
            currency: r.currency,
            delivery_time: r.delivery_time,
            pickup_time: r.pickup_time,
            dropoff_required: r.dropoff_required,
            rate_id: r.rate_id,
          })),
        })
      );
    }

    // The customer pays Fsi's card price. Terminal's rate is only used to book
    // the courier. Each card names the Terminal carrier it books with (and, where
    // Terminal returns several rates for one carrier, which of them), and that
    // rate must cost no more than the card price. If it does, or its cost can't
    // be compared, the courier is hidden and Fsi is alerted to update the card.
    const sanitizedRates: Array<Record<string, unknown>> = [];
    const problems: string[] = [];
    // Testing only (sandbox + Paystack test key): one flat price, no margin guard.
    const flatPrice = testFlatPrice();

    for (const quote of cardQuotes) {
      const match = pickTerminalRate(rates, quote.terminalSlug, quote.terminalTier);
      if (!match) {
        problems.push(`${quote.cardId}: Terminal has no matching "${quote.terminalSlug}" rate`);
        continue;
      }

      const chargePrice = flatPrice ?? quote.price;
      const terminalCost = Number(match.amount);
      if (!flatPrice && (match.currency !== "NGN" || !Number.isFinite(terminalCost))) {
        problems.push(`${quote.cardId}: Terminal returned ${String(match.currency)} ${String(match.amount)}, which can't be compared`);
        continue;
      }
      if (!flatPrice && terminalCost > quote.price) {
        problems.push(
          `${quote.cardId}: Terminal now costs ₦${Math.round(terminalCost).toLocaleString()} but your price is ₦${quote.price.toLocaleString()} (${weight}kg to ${country})`
        );
        continue;
      }

      sanitizedRates.push({
        quoteToken: signQuote(
          {
            shipmentId,
            rateId: String(match.rate_id ?? ""),
            carrierSlug: typeof match.carrier_slug === "string" ? match.carrier_slug : null,
            dropoffRequired: match.dropoff_required === true,
            amount: chargePrice,
            cardId: quote.cardId,
            requiresSenderVerification: match.requires_sender_verification === true,
            senderAddressId,
            terminalCost: Number.isFinite(terminalCost) ? Math.round(terminalCost) : undefined,
          },
          signingSecret
        ),
        requiresSenderVerification: match.requires_sender_verification === true,
        cardId: quote.cardId,
        carrierName: quote.label,
        carrierSlug: match.carrier_slug ?? null,
        amount: chargePrice,
        currency: "NGN",
        deliveryTime: quote.deliveryTime ?? match.delivery_time ?? null,
        pickupTime: match.pickup_time ?? null,
        dropoffRequired: match.dropoff_required ?? false,
        rateId: match.rate_id ?? null,
      });
    }

    if (problems.length > 0) {
      await sendAlert(
        problems.map((problem) => problem.split(":")[0]).sort().join(","),
        "a courier was hidden on the booking page",
        `${problems.join("\n")}\n\nUpdate the matching price in src/data/rates.ts.`
      );
    }

    if (sanitizedRates.length === 0) {
      return jsonResponse(200, { manualQuote: true });
    }

    return jsonResponse(200, { shipmentId, rates: sanitizedRates });
  } catch (err) {
    console.error("Book quote proxy error:", err);
    return jsonResponse(isTimeoutError(err) ? 504 : 500, {
      error: isTimeoutError(err)
        ? "The courier service is taking too long. Please try again."
        : "Something went wrong getting shipping options",
    });
  }
};
