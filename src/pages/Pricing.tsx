import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { MessageCircle, Search } from "lucide-react";
import { waLink, COUNTRIES } from "../data/brand";
import { quotesFor, regionForCountry, type CardQuote } from "../data/rates";
import Seo from "../components/Seo";
import WeightInput from "../components/WeightInput";

function formatNaira(n: number) {
  return `₦${Math.round(n).toLocaleString()}`;
}

type LookupState =
  | { kind: "idle" }
  | { kind: "found"; quotes: CardQuote[]; country: string; weight: number }
  | { kind: "manual"; country: string; weight: number };

export default function Pricing() {
  const [country, setCountry] = useState("US");
  const [customCountry, setCustomCountry] = useState("");
  const [weight, setWeight] = useState(2);
  const [lookup, setLookup] = useState<LookupState>({ kind: "idle" });

  const resolvedCountry = country || customCountry.trim();

  function handleGetRates(e: React.FormEvent) {
    e.preventDefault();
    if (!resolvedCountry) return;

    const quotes = regionForCountry(resolvedCountry)
      ? quotesFor(resolvedCountry, weight)
      : [];

    setLookup(
      quotes.length > 0
        ? { kind: "found", quotes, country: resolvedCountry, weight }
        : { kind: "manual", country: resolvedCountry, weight }
    );
  }

  return (
    <div className="pt-32 pb-24">
      <Seo
        title="Shipping Pricing & Quote Estimator"
        description="See FSI Logistics all-in prices for international delivery from Nigeria to the UK, USA and Canada, by courier and parcel weight."
        path="/pricing"
        keywords={[
          "Package Delivery Nigeria",
          "International Shipping Cost Nigeria",
        ]}
      />
      <div className="mx-auto max-w-5xl px-5 md:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-widest text-gold">
            Pricing
          </p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Know the price before you book
          </h1>
          <p className="mt-5 text-lg text-ink/60">
            Pick your destination and parcel weight to see our all-in price for each courier — international shipments only.
          </p>
        </div>

        <motion.form
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.5 }}
          onSubmit={handleGetRates}
          className="mt-14 rounded-2xl border border-black/10 bg-white p-7 sm:p-8"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Destination Country">
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="input"
              >
                {COUNTRIES.map((c) => (
                  <option key={c.label} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>

            {!country && (
              <Field label="Country (e.g. Germany)">
                <input
                  value={customCountry}
                  onChange={(e) => setCustomCountry(e.target.value)}
                  placeholder="e.g. Germany"
                  className="input"
                />
              </Field>
            )}

            <Field label="Package Weight">
                <WeightInput value={weight} onChange={setWeight} max={100} />
              </Field>

          </div>

          <button
            type="submit"
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-magenta px-6 py-3.5 text-sm font-semibold text-white transition-transform hover:scale-[1.02] disabled:opacity-60 sm:w-auto"
          >
            <Search className="h-4 w-4" />
            See Prices
          </button>

          <p className="mt-4 text-xs text-ink/40">
            Prices are doorstep delivery from our Ogba, Lagos hub. Duties, if any, are billed separately by the courier once your package clears customs abroad.
          </p>
        </motion.form>

        <AnimatePresence mode="wait">
          {lookup.kind === "found" && (
            <motion.div
              key="found"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mt-10"
            >
              <p className="mb-4 text-xs font-semibold uppercase tracking-wide text-ink/40">
                {lookup.quotes.length} courier
                {lookup.quotes.length === 1 ? "" : "s"} available for this route
              </p>
              <div className="space-y-4">
                {lookup.quotes.map((quote, index) => (
                  <motion.div
                    key={quote.cardId}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: index * 0.06 }}
                    className="rounded-2xl border border-black/10 bg-white p-6 shadow-sm sm:p-7"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="font-display text-lg font-semibold">
                          {quote.label}
                        </p>
                        <p className="mt-1 text-sm text-ink/55">
                          {quote.deliveryTime || "Delivery time confirmed at booking"}
                        </p>
                      </div>
                      <p className="font-display text-2xl font-bold text-magenta">
                        {formatNaira(quote.price)}
                      </p>
                    </div>
                  </motion.div>
                ))}
              </div>
              <Link
                to="/booking"
                className="mt-6 inline-flex items-center justify-center rounded-full bg-magenta px-6 py-3 text-sm font-semibold text-white transition-transform hover:scale-[1.02]"
              >
                Book this shipment
              </Link>
              <p className="mt-6 text-xs leading-relaxed text-ink/40">
                Prices are all-in doorstep delivery for {lookup.weight}kg.
                Import duties, if applicable, are billed separately by the
                courier once your package reaches its destination. Insurance is
                highly recommended. FSI Logistics has no control over delays
                caused by airlines or customs clearance.
              </p>
              <p className="mt-4 text-xs text-ink/50">
                Sending something heavy and not in a hurry?{" "}
                <Link to="/cargo" className="font-semibold text-magenta">
                  See our cargo rates
                </Link>
                .
              </p>
            </motion.div>
          )}

          {lookup.kind === "manual" && (
            <motion.div
              key="manual"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mx-auto mt-10 flex max-w-md flex-col items-center rounded-2xl border border-black/10 bg-white p-8 text-center shadow-sm"
            >
              <MessageCircle className="h-8 w-8 text-green" />
              <p className="mt-4 font-semibold text-ink">
                We will quote this one personally
              </p>
              <p className="mt-1.5 text-sm text-ink/55">
                We ship to {lookup.country} too. Send us the details on WhatsApp
                and we will reply with your price.
              </p>
              <a
                href={waLink(
                  `Hello FSI Logistics, I'd like a quote to ship ${lookup.weight}kg to ${lookup.country}.`
                )}
                target="_blank"
                rel="noreferrer"
                className="mt-5 flex items-center justify-center gap-2 rounded-full bg-green px-6 py-3 text-sm font-semibold text-white transition-transform hover:scale-[1.01]"
              >
                <MessageCircle className="h-4 w-4" />
                Get a quote on WhatsApp
              </a>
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
        .input:focus {
          border-color: #E5006D;
        }
        select.input option {
          background: #FFFFFF;
          color: #1B1B1B;
        }
      `}</style>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-ink/50">
        {label}
      </span>
      {children}
    </label>
  );
}
