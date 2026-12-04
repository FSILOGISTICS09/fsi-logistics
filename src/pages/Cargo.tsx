import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { waLink } from "../data/brand";
import {
  CARGO_COUNTRIES,
  currentRates,
  findCargoService,
  mentionsFish,
  quoteCargo,
  servicesForCountry,
  type CargoQuote,
  type CargoService,
} from "../data/cargo";
import Seo from "../components/Seo";
import WeightPenaltyNotice from "../components/WeightPenaltyNotice";
import { openPaystackPopup } from "../utils/paystack";
import WeightInput from "../components/WeightInput";

function formatNaira(amount: number) {
  return `₦${Math.round(amount).toLocaleString()}`;
}

interface PersonDetails {
  name: string;
  address: string;
  phone: string;
  email: string;
}

const EMPTY_PERSON: PersonDetails = { name: "", address: "", phone: "", email: "" };

function isPersonComplete(person: PersonDetails) {
  return Object.values(person).every((field) => field.trim().length > 0);
}

interface Registered {
  trackingCode: string;
  quote: CargoQuote;
  service: CargoService;
}

export default function Cargo() {
  const [country, setCountry] = useState<CargoService["country"]>("GB");
  const [serviceId, setServiceId] = useState("uk-doorstep");
  const [weightKg, setWeightKg] = useState(10);
  const [exclusive, setExclusive] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [sender, setSender] = useState<PersonDetails>(EMPTY_PERSON);
  const [receiver, setReceiver] = useState<PersonDetails>(EMPTY_PERSON);
  const [description, setDescription] = useState("");
  const [packages, setPackages] = useState("1");
  // Where fish must be booked separately, the customer says whether they have
  // any. "yes" sends them to WhatsApp for a quote instead of registering.
  const [fishAnswer, setFishAnswer] = useState<"yes" | "no" | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<Registered | null>(null);
  const [weightPenaltyAgreed, setWeightPenaltyAgreed] = useState(false);

  const services = servicesForCountry(country);
  const service = findCargoService(serviceId) ?? services[0];
  const rates = currentRates(service);
  const allowsExclusive = rates.exclusiveRatePerKg !== null;
  const fishRedirect = service.fishBookedSeparately && fishAnswer === "yes";
  const quote = useMemo(
    () => quoteCargo(service, weightKg, exclusive && allowsExclusive),
    [service, weightKg, exclusive, allowsExclusive]
  );

  function chooseCountry(nextCountry: CargoService["country"]) {
    setCountry(nextCountry);
    setServiceId(servicesForCountry(nextCountry)[0].id);
    setExclusive(false);
    setFishAnswer(null);
  }

  function chooseService(nextServiceId: string) {
    setServiceId(nextServiceId);
    setFishAnswer(null);
    if (!findCargoService(nextServiceId)?.exclusiveRatePerKg) setExclusive(false);
  }

  const canSubmit =
    isPersonComplete(sender) &&
    isPersonComplete(receiver) &&
    description.trim().length > 0 &&
    Number(packages) >= 1 &&
    weightPenaltyAgreed &&
    (!service.fishBookedSeparately || fishAnswer === "no");

  // Asks our server to confirm a payment Paystack says went through. The server
  // checks the payment with Paystack itself, then tells Fsi.
  async function finishCargo(reference: string, trackingCode: string, cargoService: CargoService, cargoQuote: CargoQuote) {
    try {
      // If Fsi's notification is still being sent (for example by the webhook),
      // wait a moment and ask again.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await fetch("/.netlify/functions/cargo-confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reference }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          setSubmitError(
            `${body?.error || "Something went wrong finishing your order."} Your payment reference is ${reference}.`
          );
          return;
        }
        if (body.status === "paid") {
          setRegistered({ trackingCode: body.trackingCode || trackingCode, quote: cargoQuote, service: cargoService });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      setSubmitError(
        `Your payment went through, but we are still finishing your order. Please contact FSI Logistics with your reference ${reference}.`
      );
    } catch (err) {
      console.error("Finishing cargo order failed:", err);
      setSubmitError(
        `Your payment went through, but we couldn't confirm your order. Please contact FSI Logistics with your reference ${reference}.`
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePay(event: React.FormEvent) {
    event.preventDefault();
    if (!quote || !canSubmit) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await fetch("/.netlify/functions/cargo-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceId: service.id,
          weightKg,
          exclusive: exclusive && allowsExclusive,
          sender,
          receiver,
          confirmsNoFish: service.fishBookedSeparately ? fishAnswer === "no" : undefined,
          cargo: { description: description.trim(), packages: Number(packages) },
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSubmitError(body?.error || "Something went wrong. Please try again.");
        setSubmitting(false);
        return;
      }

      const paidService = service;
      const paidQuote: CargoQuote = body.quote;
      await openPaystackPopup(body.accessCode, {
        onSuccess: (transaction) => {
          void finishCargo(transaction.reference || body.reference, body.trackingCode, paidService, paidQuote);
        },
        onCancel: () => {
          setSubmitError("Payment cancelled. You have not been charged.");
          setSubmitting(false);
        },
        onError: (error) => {
          setSubmitError(error.message || "The payment window couldn't load. Please try again.");
          setSubmitting(false);
        },
      });
    } catch (err) {
      console.error("Starting cargo payment failed:", err);
      setSubmitError("Couldn't start the payment. Please check your connection and try again.");
      setSubmitting(false);
    }
  }

  return (
    <div className="pt-32 pb-24">
      <Seo
        title="Cargo Shipping to the UK, USA and Canada"
        description="Ship cargo from Nigeria to the UK, USA and Canada by the kilo with FSI Logistics. See the price, register your cargo and track it online."
        path="/cargo"
        keywords={["Cargo Shipping Nigeria", "Freight to UK from Nigeria"]}
      />
      <div className="mx-auto max-w-3xl px-5 md:px-8">
        <div className="text-center">
          <p className="font-mono text-xs uppercase tracking-widest text-magenta">Cargo</p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Ship heavy items by the kilo
          </h1>
          <p className="mt-5 text-lg text-ink/60">
            Lower rates per kilo for bulk shipments to the UK, USA and Canada. Get your
            price and track every stage online.
          </p>
        </div>

        <AnimatePresence mode="wait">
          {registered ? (
            <motion.div
              key="done"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-14 flex flex-col items-center rounded-2xl border border-black/10 bg-white p-9 text-center"
            >
              <CheckCircle2 className="h-12 w-12 text-green" />
              <h2 className="mt-4 font-display text-2xl font-bold">Payment received, cargo registered</h2>
              <p className="mt-2 text-ink/60">Keep this tracking code. You will need it to track your cargo.</p>
              <p className="mt-5 rounded-full bg-black/[0.04] px-6 py-2.5 font-mono text-lg tracking-wider">
                {registered.trackingCode}
              </p>
              <p className="mt-6 max-w-md text-sm text-ink/60">
                You paid {formatNaira(registered.quote.total)}. FSI Logistics will check the weight
                when your cargo reaches us and will contact you on WhatsApp.
              </p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <Link
                  to={`/tracking?number=${registered.trackingCode}`}
                  className="rounded-full bg-magenta px-6 py-3 text-sm font-semibold text-white"
                >
                  Track This Cargo
                </Link>
                <a
                  href={waLink(
                    `Hello FSI Logistics, I just registered cargo ${registered.trackingCode}. Please confirm you have it.`
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-black/15 px-6 py-3 text-sm font-semibold text-ink"
                >
                  Message Us
                </a>
              </div>
            </motion.div>
          ) : (
            <motion.div key="form" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
              <div className="mt-14 rounded-2xl border border-black/10 bg-white p-7 sm:p-8">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Destination Country">
                    <select
                      value={country}
                      onChange={(event) => chooseCountry(event.target.value as CargoService["country"])}
                      className="input"
                    >
                      {CARGO_COUNTRIES.map((option) => (
                        <option key={option.code} value={option.code}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Estimated Weight">
                    <WeightInput value={weightKg} onChange={setWeightKg} min={1} max={2000} />
                  </Field>
                </div>

                <p className="mb-2 mt-6 text-xs font-medium uppercase tracking-wide text-ink/50">
                  Delivery option
                </p>
                <div className="space-y-3">
                  {services.map((option) => (
                    <label
                      key={option.id}
                      className={`flex cursor-pointer items-start gap-4 rounded-xl border p-4 transition-colors ${
                        option.id === service.id
                          ? "border-magenta bg-magenta/5"
                          : "border-black/10 hover:border-black/20"
                      }`}
                    >
                      <input
                        type="radio"
                        name="cargo-service"
                        checked={option.id === service.id}
                        onChange={() => chooseService(option.id)}
                        className="mt-1 accent-magenta"
                      />
                      <div className="flex-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-semibold text-ink">
                            {option.mode === "doorstep"
                              ? "Doorstep delivery"
                              : `Pickup from ${option.pickupPoint}`}
                          </p>
                          <p className="font-display font-bold text-magenta">
                            {currentRates(option).promoActive && (
                              <span className="mr-2 text-xs font-normal text-ink/40 line-through">
                                {formatNaira(option.ratePerKg)}
                              </span>
                            )}
                            {formatNaira(currentRates(option).ratePerKg)}/kg
                          </p>
                        </div>
                        <p className="mt-1 text-sm text-ink/55">
                          {option.duration} · minimum {option.minimumWeightKg}kg
                        </p>
                        {currentRates(option).promoEndsOn && (
                          <p className="mt-1.5 inline-block rounded-full bg-gold/15 px-2.5 py-0.5 text-xs font-semibold text-ink/70">
                            Promo rate until {formatPromoDate(currentRates(option).promoEndsOn!)}
                          </p>
                        )}
                      </div>
                    </label>
                  ))}
                </div>

                {allowsExclusive && (
                  <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm text-ink/70">
                    <input
                      type="checkbox"
                      checked={exclusive}
                      onChange={(event) => setExclusive(event.target.checked)}
                      className="mt-0.5 accent-magenta"
                    />
                    <span>
                      My cargo includes <strong>exclusive items</strong> (
                      {formatNaira(rates.exclusiveRatePerKg ?? 0)}/kg instead of{" "}
                      {formatNaira(rates.ratePerKg)}/kg). Not sure? Ask us on WhatsApp before you
                      register.
                    </span>
                  </label>
                )}

                {service.fishBookedSeparately && (
                  <div className="mt-6 rounded-xl border border-gold/40 bg-gold/10 p-4 text-sm text-ink/70">
                    <p className="font-semibold text-ink">
                      Does your cargo contain fish or anything fish related?
                    </p>
                    <p className="mt-1">
                      Fish can't travel with other items on this service. We book and quote it
                      separately.
                    </p>
                    <div className="mt-3 flex gap-6">
                      {(["no", "yes"] as const).map((answer) => (
                        <label key={answer} className="flex cursor-pointer items-center gap-2">
                          <input
                            type="radio"
                            name="cargo-fish"
                            checked={fishAnswer === answer}
                            onChange={() => setFishAnswer(answer)}
                            className="accent-magenta"
                          />
                          <span className="font-medium text-ink">{answer === "yes" ? "Yes" : "No"}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {fishRedirect && (
                  <div className="mt-7 flex flex-col items-center rounded-xl bg-black/[0.03] p-7 text-center">
                    <p className="font-semibold text-ink">We will quote your fish items personally</p>
                    <p className="mt-1.5 max-w-sm text-sm text-ink/60">
                      Send us the details on WhatsApp and we will reply with a price. Any other items
                      can be registered here separately.
                    </p>
                    <a
                      href={waLink(
                        `Hello FSI Logistics, I'd like a quote to ship fish items (about ${weightKg}kg) to the USA, doorstep delivery.`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-5 rounded-full bg-green px-6 py-3 text-sm font-semibold text-white"
                    >
                      Get a fish quote on WhatsApp
                    </a>
                  </div>
                )}

                {quote && !fishRedirect && (
                  <div className="mt-7 rounded-xl bg-black/[0.03] p-5 text-sm">
                    <div className="flex justify-between text-ink/60">
                      <span>
                        Billed weight
                        {weightKg < service.minimumWeightKg
                          ? ` (minimum ${service.minimumWeightKg}kg`
                          : ` (${weightKg}kg`}
                        {service.palletKg > 0 ? ` + ${service.palletKg}kg pallet)` : ")"}
                      </span>
                      <span>{quote.billedWeightKg}kg</span>
                    </div>
                    <div className="mt-2 flex justify-between text-ink/60">
                      <span>
                        {quote.billedWeightKg}kg × {formatNaira(quote.ratePerKg)}
                        {quote.promoApplied ? " (promo rate)" : ""}
                      </span>
                      <span>{formatNaira(quote.freightCost)}</span>
                    </div>
                    {quote.handlingFee > 0 && (
                      <div className="mt-2 flex justify-between text-ink/60">
                        <span>Handling fee</span>
                        <span>{formatNaira(quote.handlingFee)}</span>
                      </div>
                    )}
                    <div className="mt-3 flex justify-between border-t border-black/10 pt-3 font-display text-lg font-bold">
                      <span>Estimated total</span>
                      <span className="text-magenta">{formatNaira(quote.total)}</span>
                    </div>
                    <p className="mt-4 text-xs leading-relaxed text-ink/50">
                      {service.mode === "doorstep"
                        ? "Our partners abroad take over once your cargo arrives and contact the receiver to arrange delivery to their door."
                        : `The receiver collects from ${service.pickupPoint} and pays a clearance fee abroad.`}{" "}
                      Cargo is billed on the weight we confirm when it reaches us, so this is an
                      estimate.
                    </p>
                  </div>
                )}

                {!showForm && !fishRedirect && (
                  <button
                    type="button"
                    onClick={() => setShowForm(true)}
                    className="mt-7 w-full rounded-full bg-magenta px-6 py-3.5 text-sm font-semibold text-white transition-transform hover:scale-[1.01] sm:w-auto"
                  >
                    Register This Cargo
                  </button>
                )}
              </div>

              {showForm && !fishRedirect && (
                <form
                  onSubmit={handlePay}
                  className="mt-8 rounded-2xl border border-black/10 bg-white p-7 sm:p-8"
                >
                  <PersonFields title="Sender details" person={sender} onChange={setSender} addressLabel="Address" />
                  <PersonFields
                    title="Receiver details"
                    person={receiver}
                    onChange={setReceiver}
                    addressLabel="Full address (with postal code)"
                  />

                  <h2 className="mt-8 font-display text-lg font-semibold">Cargo details</h2>
                  <div className="mt-4 grid gap-5 sm:grid-cols-[1fr_8rem]">
                    <Field label="What is in the cargo?">
                      <input
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        maxLength={300}
                        placeholder="e.g. Clothes and foodstuff"
                        className="input"
                      />
                    </Field>
                    <Field label="Packages">
                      <input
                        type="number"
                        min={1}
                        value={packages}
                        onChange={(event) => setPackages(event.target.value)}
                        className="input"
                      />
                    </Field>
                  </div>

                  {service.fishBookedSeparately && mentionsFish(description) && (
                    <p className="mt-6 flex items-start gap-2 text-sm text-magenta">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Your description mentions fish. Fish can't go in this shipment, so please
                        message us on WhatsApp for a fish quote.
                      </span>
                    </p>
                  )}

                  {submitError && (
                    <div className="mt-6 flex items-start gap-2 text-sm text-magenta">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {quote && (
                    <WeightPenaltyNotice
                      amount={quote.total}
                      subject="cargo"
                      agreed={weightPenaltyAgreed}
                      onChange={setWeightPenaltyAgreed}
                    />
                  )}

                  <button
                    type="submit"
                    disabled={!canSubmit || submitting}
                    className="mt-7 flex w-full items-center justify-center gap-2 rounded-full bg-magenta px-7 py-3.5 text-sm font-semibold text-white transition-transform hover:scale-[1.01] disabled:opacity-40 sm:w-auto"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {submitting ? "Processing…" : quote ? `Pay ${formatNaira(quote.total)}` : "Pay"}
                  </button>
                  <p className="mt-4 text-xs text-ink/45">
                    You pay now on the weight you entered, securely through Paystack.
                  </p>
                </form>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <style>{`
        .input {
          width: 100%;
          border-radius: 0.75rem;
          border: 1px solid rgba(0,0,0,0.12);
          background: rgba(0,0,0,0.02);
          padding: 0.7rem 1rem;
          font-size: 0.875rem;
          color: #1B1B1B;
          outline: none;
        }
        .input:focus { border-color: #E5006D; }
        select.input option { background: #FFFFFF; color: #1B1B1B; }
      `}</style>
    </div>
  );
}

function formatPromoDate(isoDate: string) {
  return new Date(`${isoDate}T12:00:00+01:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });
}

function PersonFields({
  title,
  person,
  onChange,
  addressLabel,
}: {
  title: string;
  person: PersonDetails;
  onChange: (next: PersonDetails) => void;
  addressLabel: string;
}) {
  return (
    <div className="mt-2 first:mt-0 [&:not(:first-child)]:mt-8">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      <div className="mt-4 grid gap-5 sm:grid-cols-2">
        <Field label="Full Name">
          <input
            value={person.name}
            onChange={(event) => onChange({ ...person, name: event.target.value })}
            className="input"
          />
        </Field>
        <Field label="Phone Number">
          <input
            value={person.phone}
            onChange={(event) => onChange({ ...person, phone: event.target.value })}
            className="input"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label={addressLabel}>
            <input
              value={person.address}
              onChange={(event) => onChange({ ...person, address: event.target.value })}
              className="input"
            />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Email">
            <input
              type="email"
              value={person.email}
              onChange={(event) => onChange({ ...person, email: event.target.value })}
              className="input"
            />
          </Field>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-ink/50">
        {label}
      </span>
      {children}
    </label>
  );
}
